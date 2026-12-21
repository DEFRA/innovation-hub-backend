/**
 * Content versions: complete sets of pack content. A version is built, then completed, and only
 * a complete version can be active. Exactly one version is active at a time; older ones are kept
 * so an admin can switch back.
 */
const collection = (db) => db.collection('contentVersions')

export const contentVersionSources = ['fixture', 'import']

export async function createContentVersionIndexes(db) {
  // The database itself refuses a second active version.
  await collection(db).createIndex(
    { active: 1 },
    { unique: true, partialFilterExpression: { active: true } }
  )
}

export async function createContentVersion(
  db,
  { id, source, now = new Date() }
) {
  if (!contentVersionSources.includes(source)) {
    throw new Error(`Unknown content version source: ${source}`)
  }

  await collection(db).insertOne({
    _id: id,
    source,
    createdAt: now,
    status: 'building',
    active: false
  })
}

export async function completeContentVersion(db, id) {
  const { matchedCount } = await collection(db).updateOne(
    { _id: id, status: 'building' },
    { $set: { status: 'complete' } }
  )

  if (matchedCount === 0) {
    throw new Error(`Content version ${id} is not being built`)
  }
}

export async function activateContentVersion(db, id) {
  const version = await collection(db).findOne({ _id: id })

  if (version?.status !== 'complete') {
    throw new Error(`Only a complete content version can be active: ${id}`)
  }

  await collection(db).updateMany(
    { active: true, _id: { $ne: id } },
    { $set: { active: false } }
  )
  await collection(db).updateOne({ _id: id }, { $set: { active: true } })
}

export async function findActiveContentVersion(db) {
  const version = await collection(db).findOne({
    active: true,
    status: 'complete'
  })

  return (
    version && {
      id: version._id,
      source: version.source,
      createdAt: version.createdAt
    }
  )
}
