/**
 * Content versions: complete sets of pack content. A version is built, then completed or failed,
 * and only a complete version can be active. Older complete versions are kept so an admin can
 * switch back.
 *
 * Which version is active is held in one document in `contentState`, so a switch is a single
 * write and readers never see a moment with no active version, or two.
 */
const versions = (db) => db.collection('contentVersions')
const state = (db) => db.collection('contentState')

const activeStateId = 'active'
const duplicateKey = 11000
const namespaceNotFound = 26
const indexNotFound = 27

export const contentVersionSources = ['fixture', 'import']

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
    contentHash,
    snapshotCommit,
    deltaCommit
  }
) {
  if (!contentVersionSources.includes(source)) {
    throw new Error(`Unknown content version source: ${source}`)
  }

  const optional = Object.fromEntries(
    Object.entries({
      importId,
      importedBy,
      contentHash,
      snapshotCommit,
      deltaCommit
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

function toContentVersion(version, { active }) {
  const {
    _id,
    source,
    createdAt,
    status,
    snapshotCommit,
    deltaCommit,
    counts
  } = version

  return {
    id: _id,
    source,
    createdAt,
    status,
    active,
    ...(snapshotCommit && { snapshotCommit }),
    ...(deltaCommit && { deltaCommit }),
    ...(counts && { counts })
  }
}
