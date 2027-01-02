import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { audit } from '@defra/cdp-auditing'

import { mediaKey } from '#/common/helpers/media-store.js'
import { config } from '#/config.js'
import {
  PackageError,
  checkPackage,
  openZipPackage
} from '#/content/package.js'
import { composeCards } from '#/content/compose-cards.js'
import { isAuthoringOn } from './authoring-switch.js'
import { isEditingOn } from './editing-switch.js'
import { insertContentItems, insertMediaFiles } from './content-items.js'
import {
  activateContentVersion,
  completeContentVersion,
  contentLock,
  createContentVersion,
  failContentVersion,
  findActiveContentVersion,
  removeOldContentVersions
} from './content-versions.js'

/**
 * Imports of content packages. An import waits for CDP's uploader to scan the package, is ready
 * once the file is clean, and runs when an admin starts it: the whole package is checked, then
 * written as a new content version, which becomes active only when it is complete.
 *
 * Only one import is open at a time: the database refuses a second. Checking and loading also
 * run under the `content-import` lock, which frees itself if the service stops, so anything left
 * part way with no lock held was interrupted and is failed.
 *
 * After card writing is switched on, the service keeps the cards: an import takes the rest of the
 * pack from the package, composes the service's cards into it (research R3, R4), and records the
 * keys of the package's cards it left out (FR-029).
 *
 * The application logs hold IDs, states and counts only: never copy or personal data.
 */
const imports = (db) => db.collection('contentImports')
const versions = (db) => db.collection('contentVersions')

export const lockName = contentLock
export const abandonedAfter = 60 * 60 * 1000
const keptFor = 90 * 24 * 60 * 60
const duplicateKey = 11000

export class ImportRefused extends Error {}

export async function prepareContentImports(db) {
  // The database refuses a second open import.
  await imports(db).createIndex(
    { open: 1 },
    { unique: true, partialFilterExpression: { open: true } }
  )
  await imports(db).createIndex({ startedAt: -1 })
  await imports(db).createIndex(
    { startedAt: 1 },
    { expireAfterSeconds: keptFor, name: 'removed_after_90_days' }
  )
}

/**
 * Refuses an import once editing the pack is switched on, as it would undo what editors have
 * written (spec 006 research R8).
 */
export async function mustTakeImports(db) {
  if (await isEditingOn(db)) {
    throw new ImportRefused(
      'The pack is edited in this service, so a content package can no longer be imported'
    )
  }
}

/** Records a new import, waiting for its scan. Refused while another import is open. */
export async function createImport(
  db,
  { locker, logger, id, startedBy, now = new Date() }
) {
  await mustTakeImports(db)
  await tidyUp(db, { locker, logger, now })

  try {
    await imports(db).insertOne({
      _id: id,
      startedBy,
      startedAt: now,
      updatedAt: now,
      status: 'waiting-for-scan',
      open: true
    })
  } catch (error) {
    if (error.code === duplicateKey) {
      throw new ImportRefused('Another import is open')
    }
    throw error
  }

  logger.info(`Import ${id}: waiting for its virus scan`)
}

/** The open import, if there is one. */
export async function findOpenImport(db) {
  const found = await imports(db).findOne({ open: true })
  return found && toImport(found)
}

export async function findImport(db, id) {
  const found = await imports(db).findOne({ _id: id })
  return found && toImport(found)
}

/** Recent imports, newest first. Fails abandoned imports first, so the list is current. */
export async function listImports(
  db,
  { logger, now = new Date(), limit = 20 }
) {
  await failAbandoned(db, { logger, now })

  const found = await imports(db)
    .find()
    .sort({ startedAt: -1 })
    .limit(limit)
    .toArray()
  return found.map(toImport)
}

/** The scan found the file clean: the import is ready for an admin to start. */
export async function markImportReady(
  db,
  id,
  { s3Key, fileName, logger, now = new Date() }
) {
  const { matchedCount } = await imports(db).updateOne(
    { _id: id, status: 'waiting-for-scan' },
    { $set: { status: 'ready', s3Key, fileName, updatedAt: now } }
  )
  if (matchedCount === 1) {
    logger.info(`Import ${id}: ready`)
  }
}

/** Ends an import that cannot go on, such as one whose file the scan rejected. */
export async function failImport(
  db,
  id,
  { errors, fileName, logger, now = new Date() }
) {
  const found = await imports(db).findOne({ _id: id, open: true })
  if (found) {
    if (fileName) {
      await imports(db).updateOne({ _id: id }, { $set: { fileName } })
      found.fileName = fileName
    }
    await finish(db, found, { status: 'failed', errors }, { logger, now })
  }
}

/**
 * Starts a ready import: takes the `content-import` lock and marks the import `checking`, then
 * returns with the rest of the run under way as `finished`. Refused, with nothing changed, if the
 * import is not ready or another import holds the lock. The run checks the whole package, then
 * writes it as a new version and makes that version active; any failure leaves the active version
 * as it was.
 */
export async function startImport(db, options) {
  const { locker, logger, id, now = () => new Date() } = options
  const lock = await locker.lock(lockName)
  if (!lock) {
    throw new ImportRefused('Another import is running')
  }

  let found
  try {
    await mustTakeImports(db)
    await failInterrupted(db, { logger, now: now() })

    found = await imports(db).findOne({ _id: id })
    if (found?.status !== 'ready') {
      throw new ImportRefused('The import is not ready')
    }

    await setStatus(db, found, 'checking', { logger, now: now() })
  } catch (error) {
    await lock.free()
    throw error
  }

  return { finished: carryOn(db, { ...options, now, found, lock }) }
}

/** Runs a ready import to the end. */
export async function runImport(db, options) {
  const { finished } = await startImport(db, options)
  return finished
}

async function carryOn(db, { mediaStore, logger, id, now, found, lock }) {
  let folder
  let source
  let versionId

  try {
    folder = await mkdtemp(join(tmpdir(), 'content-import-'))
    const zipPath = join(folder, 'package.zip')
    await pipeline(
      await mediaStore.readPackage(found.s3Key),
      createWriteStream(zipPath)
    )

    try {
      source = await openZipPackage(zipPath)
    } catch (error) {
      if (!(error instanceof PackageError)) throw error
      return await finish(
        db,
        found,
        { status: 'failed', errors: [error.problem] },
        { logger, now: now() }
      )
    }

    const checked = await checkPackage(source, {
      compose: await cardsComposer(db)
    })
    if (checked.errorCount > 0) {
      return await finish(
        db,
        found,
        {
          status: 'failed',
          errors: checked.errors,
          errorCount: checked.errorCount
        },
        { logger, now: now() }
      )
    }

    if (await matchesActiveVersion(db, checked.manifest.contentHash)) {
      return await finish(
        db,
        found,
        { status: 'complete', unchanged: true, summary: checked.summary },
        { logger, now: now() }
      )
    }

    versionId = randomUUID()
    await createContentVersion(db, {
      id: versionId,
      source: 'import',
      now: now(),
      importId: id,
      importedBy: found.startedBy,
      ...versionDetails(checked.manifest)
    })
    await setStatus(db, found, 'loading', { logger, now: now(), versionId })
    await loadVersion(db, { mediaStore, source, checked, versionId })
    await activateContentVersion(db, versionId, {
      switchedBy: 'import',
      now: now()
    })
    // The new version is active whatever happens here: what is left is removed after the next
    await removeOldContentVersions(db, {
      mediaStore,
      logger,
      keep: config.get('contentVersionsKept')
    }).catch((error) => {
      logger.warn(
        `Import ${id}: older versions could not be removed (${error.name})`
      )
    })

    return await finish(
      db,
      found,
      {
        status: 'complete',
        versionId,
        summary: checked.summary,
        leftOut: checked.leftOut
      },
      { logger, now: now() }
    )
  } catch (error) {
    logger.error(`Import ${id}: stopped by ${error.name}`)
    if (versionId) {
      await failContentVersion(db, versionId).catch(() => {})
    }
    await finish(
      db,
      found,
      {
        status: 'failed',
        errors: [
          {
            code: 'IMPORT_STOPPED',
            where: 'import',
            message:
              'The import stopped part way. Nothing has changed: the content people see is as it was. Try again, or ask the team to check the logs'
          }
        ]
      },
      { logger, now: now() }
    )
    throw error
  } finally {
    source?.close()
    if (folder) await rm(folder, { recursive: true, force: true })
    // The uploaded package is not kept once an import has run.
    await mediaStore.deleteKeys([found.s3Key]).catch(() => {
      logger.warn(`Import ${id}: the uploaded package could not be deleted`)
    })
    await lock.free()
  }
}

/**
 * After card writing is switched on, composes the service's published cards into a package's
 * items; before, nothing. Read under the lock, so no publish changes the cards meanwhile.
 */
async function cardsComposer(db) {
  if (!(await isAuthoringOn(db))) {
    return undefined
  }
  const cards = await db
    .collection('playcards')
    .find({ number: { $exists: true } })
    .toArray()
  return (items) => composeCards(items, cards)
}

/** The details of a version that come from the package's package.json. */
export function versionDetails({
  contentHash,
  snapshotCommit,
  deltaCommit,
  createdAt
}) {
  // The manifest's createdAt is the date of the content's commit in the Hub's copy, not of the
  // export, so pages can say how current the content is
  return {
    contentHash,
    snapshotCommit,
    deltaCommit,
    contentDate: new Date(createdAt)
  }
}

/**
 * Writes a checked package into a version that is being built: its media to the bucket, then its
 * media files and items, then marks it complete. Making it active is left to the caller.
 */
export async function loadVersion(
  db,
  { mediaStore, source, checked, versionId }
) {
  const files = []
  for (const { path, size, contentType } of checked.media) {
    const contents = await source.read(path)
    const key = mediaKey(contents, path)
    await mediaStore.putMediaFile({ key, contents, contentType })
    files.push({ path, key, contentType, size })
  }
  await insertMediaFiles(db, versionId, files)
  await insertContentItems(db, versionId, checked.items)
  await completeContentVersion(db, versionId, {
    counts: { ...checked.summary.items, media: files.length }
  })
}

/**
 * Before a new import: fails imports abandoned before they ran, and, when no import is running,
 * any left part way by a stopped service.
 */
async function tidyUp(db, { locker, logger, now }) {
  await failAbandoned(db, { logger, now })

  const lock = await locker.lock(lockName)
  if (lock) {
    try {
      await failInterrupted(db, { logger, now })
    } finally {
      await lock.free()
    }
  }
}

/** Fails imports left waiting for their scan or to be started for more than an hour. */
async function failAbandoned(db, { logger, now }) {
  const abandoned = await imports(db)
    .find({
      status: { $in: ['waiting-for-scan', 'ready'] },
      updatedAt: { $lt: new Date(now.getTime() - abandonedAfter) }
    })
    .toArray()

  for (const found of abandoned) {
    await finish(
      db,
      found,
      {
        status: 'failed',
        errors: [
          {
            code: 'IMPORT_ABANDONED',
            where: 'import',
            message:
              'The import was not finished within an hour, so it was stopped. Upload the package again'
          }
        ]
      },
      { logger, now }
    )
  }
}

/** Fails imports and versions left part way. Only call while holding the lock. */
async function failInterrupted(db, { logger, now }) {
  const interrupted = await imports(db)
    .find({ status: { $in: ['checking', 'loading'] } })
    .toArray()

  for (const found of interrupted) {
    await finish(
      db,
      found,
      {
        status: 'failed',
        errors: [
          {
            code: 'IMPORT_INTERRUPTED',
            where: 'import',
            message:
              'The service stopped during the import. Nothing has changed: upload the package again'
          }
        ]
      },
      { logger, now }
    )
  }

  const { modifiedCount } = await versions(db).updateMany(
    { status: 'building' },
    { $set: { status: 'failed' } }
  )
  if (modifiedCount > 0) {
    logger.info(`Marked ${modifiedCount} half-built content versions failed`)
  }
}

async function matchesActiveVersion(db, contentHash) {
  const active = await findActiveContentVersion(db)
  if (!active) return false
  const version = await versions(db).findOne({ _id: active.id })
  return version?.contentHash === contentHash
}

async function setStatus(db, found, status, { logger, now, versionId }) {
  await imports(db).updateOne(
    { _id: found._id },
    { $set: { status, updatedAt: now, ...(versionId && { versionId }) } }
  )
  found.status = status
  logger.info(`Import ${found._id}: ${status}`)
}

/** Ends an import, records its outcome, and sends the content-import audit event. */
async function finish(db, found, outcome, { logger, now }) {
  const { status, errors, errorCount, summary, versionId, unchanged, leftOut } =
    outcome
  const ended = {
    status,
    finishedAt: now,
    updatedAt: now,
    ...(errors && { errors, errorCount: errorCount ?? errors.length }),
    ...(summary && { summary }),
    ...(versionId && { versionId }),
    ...(unchanged && { unchanged }),
    ...(leftOut && { leftOut })
  }

  await imports(db).updateOne(
    { _id: found._id },
    { $set: ended, $unset: { open: '' } }
  )
  found.status = status

  const result = unchanged ? 'unchanged' : status
  logger.info(
    `Import ${found._id}: ${result}` +
      (ended.errorCount ? ` with ${ended.errorCount} errors` : '')
  )
  audit({
    event: 'content-import',
    service: 'backend',
    oid: found.startedBy,
    importId: found._id,
    fileName: found.fileName,
    outcome: result,
    ...(summary && { counts: { ...summary.items, media: summary.media } }),
    ...(ended.errorCount && { errorCount: ended.errorCount }),
    ...(leftOut && { leftOut: leftOut.length })
  })

  return toImport({ ...found, ...ended })
}

function toImport(found) {
  const {
    _id,
    status,
    startedAt,
    finishedAt,
    fileName,
    versionId,
    unchanged,
    summary,
    errors,
    errorCount,
    leftOut
  } = found

  return {
    id: _id,
    status,
    startedAt,
    ...(finishedAt && { finishedAt }),
    ...(fileName && { fileName }),
    ...(versionId && { versionId }),
    ...(unchanged && { unchanged }),
    ...(summary && { summary }),
    ...(leftOut && { leftOut }),
    ...(errors && { errors, errorCount })
  }
}
