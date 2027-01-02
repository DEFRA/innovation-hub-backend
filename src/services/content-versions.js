import { audit } from '@defra/cdp-auditing'

/**
 * Content versions: complete sets of pack content. A version is built, then completed or failed,
 * and only a complete version can be active. Older complete versions are kept so an admin can
 * switch back.
 *
 * Which version is active is held in one document in `contentState`, so a switch is a single
 * write and readers never see a moment with no active version, or two.
 *
 * Changes to which versions exist or are active run under the `content-import` lock: an import
 * while it checks and loads, and an admin's switch, so neither sees the other half done.
 */
const versions = (db) => db.collection('contentVersions')
const state = (db) => db.collection('contentState')
const items = (db) => db.collection('contentItems')
const mediaFiles = (db) => db.collection('mediaFiles')

const activeStateId = 'active'
const duplicateKey = 11000
const namespaceNotFound = 26
const indexNotFound = 27

export const contentVersionSources = ['fixture', 'import', 'publish']
export const contentLock = 'content-import'

export class SwitchRefused extends Error {
  /** @param {'not-found' | 'not-complete' | 'busy'} reason */
  constructor(reason, message) {
    super(message)
    this.reason = reason
  }
}

/**
 * Prepares the store at start-up. Spec 001 marked the active version with an `active` flag on
 * each version, with a unique index; that moves into `contentState`, and the flag and its index
 * go. Safe to run on every start, and by several instances at once.
 */
export async function prepareContentVersions(db, { now = new Date() } = {}) {
  const flagged = await versions(db).findOne({
    active: true,
    status: 'complete'
  })

  if (flagged) {
    try {
      await state(db).updateOne(
        { _id: activeStateId },
        {
          $setOnInsert: {
            versionId: flagged._id,
            switchedAt: now,
            // Spec 001 could only make a version active by seeding fixtures.
            switchedBy: 'seed'
          }
        },
        { upsert: true }
      )
    } catch (error) {
      // Another instance moved it first.
      if (error.code !== duplicateKey) throw error
    }
  }

  await versions(db).updateMany(
    { active: { $exists: true } },
    { $unset: { active: '' } }
  )

  try {
    await versions(db).dropIndex('active_1')
  } catch (error) {
    // Already gone, or the collection does not exist yet.
    if (![namespaceNotFound, indexNotFound].includes(error.code)) throw error
  }
}

export async function createContentVersion(
  db,
  {
    id,
    source,
    now = new Date(),
    importId,
    importedBy,
    publishedBy,
    cardId,
    entry,
    contentHash,
    snapshotCommit,
    deltaCommit,
    contentDate
  }
) {
  if (!contentVersionSources.includes(source)) {
    throw new Error(`Unknown content version source: ${source}`)
  }

  const optional = Object.fromEntries(
    Object.entries({
      importId,
      importedBy,
      publishedBy,
      cardId,
      entry,
      contentHash,
      snapshotCommit,
      deltaCommit,
      contentDate
    }).filter(([, value]) => value !== undefined)
  )

  await versions(db).insertOne({
    _id: id,
    source,
    createdAt: now,
    status: 'building',
    ...optional
  })
}

export async function completeContentVersion(db, id, { counts } = {}) {
  const { matchedCount } = await versions(db).updateOne(
    { _id: id, status: 'building' },
    { $set: { status: 'complete', ...(counts && { counts }) } }
  )

  if (matchedCount === 0) {
    throw new Error(`Content version ${id} is not being built`)
  }
}

/** Marks a version that did not finish building as failed, so it can never become active. */
export async function failContentVersion(db, id) {
  const { matchedCount } = await versions(db).updateOne(
    { _id: id, status: 'building' },
    { $set: { status: 'failed' } }
  )

  if (matchedCount === 0) {
    throw new Error(`Content version ${id} is not being built`)
  }
}

/**
 * Makes a complete version active, in one write. `switchedBy` is the admin's object ID, or
 * `import` or `seed`. Returns the ID of the version it replaced, if any.
 */
export async function activateContentVersion(
  db,
  id,
  { switchedBy, now = new Date() }
) {
  if (!switchedBy) {
    throw new Error('Say who or what is making the content version active')
  }

  const version = await versions(db).findOne({ _id: id })

  if (version?.status !== 'complete') {
    throw new Error(`Only a complete content version can be active: ${id}`)
  }

  const previous = await state(db).findOneAndUpdate(
    { _id: activeStateId },
    { $set: { versionId: id, switchedAt: now, switchedBy } },
    { upsert: true, returnDocument: 'before' }
  )

  return previous?.versionId
}

/**
 * An admin makes a kept, complete version active, under the `content-import` lock, and the
 * `content-version-activated` audit event records it with the version it replaced. Making the
 * active version active again changes nothing and sends no event. Refused with `SwitchRefused`
 * if there is no such version, it is not complete, or an import is running.
 */
export async function switchContentVersion(
  db,
  id,
  { locker, logger, oid, now = new Date() }
) {
  const lock = await locker.lock(contentLock)
  if (!lock) {
    throw new SwitchRefused('busy', 'An import is running')
  }

  let previous
  try {
    const version = await versions(db).findOne({ _id: id })
    if (!version) {
      throw new SwitchRefused('not-found', `No content version ${id}`)
    }
    if (version.status !== 'complete') {
      throw new SwitchRefused(
        'not-complete',
        `Content version ${id} is not complete`
      )
    }

    const active = await state(db).findOne({ _id: activeStateId })
    if (active?.versionId === id) {
      return
    }

    previous = await activateContentVersion(db, id, { switchedBy: oid, now })
  } finally {
    await lock.free()
  }

  logger.info(
    `Content version ${id} made active, replacing ${previous ?? 'none'}`
  )
  audit({
    event: 'content-version-activated',
    service: 'backend',
    oid,
    versionId: id,
    ...(previous && { replacedVersionId: previous })
  })
}

/**
 * Keeps the newest `keep` complete versions and the active one, and removes the rest: failed
 * versions and older complete ones, with their items, their media records and the media files no
 * other version uses. Runs under the `content-import` lock, after an import. Versions are marked
 * `removing` first, so none is listed or made active part way, and a removal that stops part way
 * is finished by the next. Returns the IDs removed and how many media files were deleted.
 */
export async function removeOldContentVersions(
  db,
  { mediaStore, logger, keep }
) {
  const [newest, active] = await Promise.all([
    versions(db)
      .find({ status: 'complete' }, { projection: { _id: 1 } })
      .sort({ createdAt: -1 })
      .limit(keep)
      .toArray(),
    state(db).findOne({ _id: activeStateId })
  ])
  const kept = [...newest.map(({ _id }) => _id), active?.versionId].filter(
    Boolean
  )

  await versions(db).updateMany(
    { _id: { $nin: kept }, status: { $in: ['complete', 'failed'] } },
    { $set: { status: 'removing' } }
  )
  const removing = await versions(db).distinct('_id', { status: 'removing' })
  if (removing.length === 0) {
    return { removed: [], mediaDeleted: 0 }
  }

  // A media file is kept at a key made from its contents, so versions share keys.
  const theirKeys = await mediaFiles(db).distinct('key', {
    versionId: { $in: removing }
  })
  const usedElsewhere = new Set(
    await mediaFiles(db).distinct('key', {
      versionId: { $nin: removing },
      key: { $in: theirKeys }
    })
  )
  // An entry's history, and a file an editor uploaded, keep their files (spec 006 research R5)
  for (const [collection, field] of [
    ['packChanges', 'media.key'],
    ['packFiles', 'key']
  ]) {
    for (const key of await db
      .collection(collection)
      .distinct(field, { [field]: { $in: theirKeys } })) {
      usedElsewhere.add(key)
    }
  }
  const unused = theirKeys.filter((key) => !usedElsewhere.has(key))

  await mediaStore.deleteKeys(unused)
  await items(db).deleteMany({ versionId: { $in: removing } })
  await mediaFiles(db).deleteMany({ versionId: { $in: removing } })
  await versions(db).deleteMany({ _id: { $in: removing } })

  logger.info(
    `Removed ${removing.length} content versions and ${unused.length} media files`
  )
  return { removed: removing, mediaDeleted: unused.length }
}

export async function findActiveContentVersion(db) {
  const active = await state(db).findOne({ _id: activeStateId })

  if (!active) {
    return null
  }

  const version = await versions(db).findOne({
    _id: active.versionId,
    status: 'complete'
  })

  return version && toContentVersion(version, { active: true })
}

/**
 * The kept versions, newest first, with the active one marked. Only complete versions: one
 * being built or one that failed was never content anyone could see. A version made by an import
 * says who imported it, and one made by a publish who published it and which card, with their
 * name from the people who have signed in.
 */
export async function listContentVersions(db) {
  const [found, active] = await Promise.all([
    versions(db).find({ status: 'complete' }).sort({ createdAt: -1 }).toArray(),
    state(db).findOne({ _id: activeStateId })
  ])

  const oids = [
    ...new Set(
      found
        .flatMap(({ importedBy, publishedBy }) => [importedBy, publishedBy])
        .filter(Boolean)
    )
  ]
  const people =
    oids.length === 0
      ? []
      : await db
          .collection('people')
          .find({ _id: { $in: oids } }, { projection: { name: 1 } })
          .toArray()
  const nameOf = new Map(people.map(({ _id, name }) => [_id, name]))

  return found.map((version) => ({
    ...toContentVersion(version, { active: version._id === active?.versionId }),
    ...(version.importId && { importId: version.importId }),
    ...(version.importedBy && {
      importedBy: {
        oid: version.importedBy,
        name: nameOf.get(version.importedBy) ?? null
      }
    }),
    ...(version.publishedBy && {
      publishedBy: {
        oid: version.publishedBy,
        name: nameOf.get(version.publishedBy) ?? null
      },
      ...(version.cardId && { cardId: version.cardId }),
      ...(version.entry && { entry: version.entry })
    })
  }))
}

function toContentVersion(version, { active }) {
  const {
    _id,
    source,
    createdAt,
    status,
    snapshotCommit,
    deltaCommit,
    contentDate,
    counts
  } = version

  return {
    id: _id,
    source,
    createdAt,
    // When the content itself is from: its package's date, or, for versions imported before
    // versions kept it, when it was imported
    contentDate: contentDate ?? createdAt,
    status,
    active,
    ...(snapshotCommit && { snapshotCommit }),
    ...(deltaCommit && { deltaCommit }),
    ...(counts && { counts })
  }
}
