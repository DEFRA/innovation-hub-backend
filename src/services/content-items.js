import { findActiveContentVersion } from './content-versions.js'

/**
 * The content of each version: its items, and the media files they use. Items and media are
 * written while a version is being built. Reads only ever use the active version, so a reader can
 * never choose another one.
 */
const items = (db) => db.collection('contentItems')
const mediaFiles = (db) => db.collection('mediaFiles')
const versions = (db) => db.collection('contentVersions')

export async function prepareContentItems(db) {
  await items(db).createIndex(
    { versionId: 1, kind: 1, key: 1 },
    { unique: true }
  )
  await items(db).createIndex(
    { versionId: 1, path: 1 },
    { unique: true, partialFilterExpression: { path: { $exists: true } } }
  )
  await items(db).createIndex({ versionId: 1, kind: 1, order: 1, key: 1 })
  await mediaFiles(db).createIndex({ versionId: 1, path: 1 }, { unique: true })
}

async function assertBuilding(db, versionId) {
  const version = await versions(db).findOne({ _id: versionId })

  if (version?.status !== 'building') {
    throw new Error(`Content version ${versionId} is not being built`)
  }
}

/** Adds items to a version being built. Each is `{ kind, key, path?, order?, data }`. */
export async function insertContentItems(db, versionId, newItems) {
  await assertBuilding(db, versionId)
  if (newItems.length === 0) return

  await items(db).insertMany(
    newItems.map(({ kind, key, path, order, data }) => ({
      versionId,
      kind,
      key,
      ...(path !== undefined && { path }),
      ...(order !== undefined && { order }),
      data
    }))
  )
}

/** Records the media files of a version being built. Each is `{ path, key, contentType, size }`. */
export async function insertMediaFiles(db, versionId, files) {
  await assertBuilding(db, versionId)
  if (files.length === 0) return

  await mediaFiles(db).insertMany(
    files.map(({ path, key, contentType, size }) => ({
      versionId,
      path,
      key,
      contentType,
      size
    }))
  )
}

/** One item of the active version, by its kind and key. */
export async function findActiveItem(db, kind, key) {
  return withActiveVersion(db, async (versionId) => {
    const item = await items(db).findOne({ versionId, kind, key })
    return item && (await withMedia(db, versionId, [item]))[0]
  })
}

/** Every item of one kind in the active version, in order. */
export async function listActiveItems(db, kind) {
  return withActiveVersion(db, async (versionId) => {
    const found = await items(db)
      .find({ versionId, kind })
      .sort({ order: 1, key: 1 })
      .toArray()

    return { version: versionId, items: await withMedia(db, versionId, found) }
  })
}

/**
 * What a page address means in the active version: the item whose page it is, or, for an old
 * address, the current address to send people to.
 */
export async function findActivePath(db, path) {
  return withActiveVersion(db, async (versionId) => {
    const item = await items(db).findOne({ versionId, path })
    if (item) {
      return (await withMedia(db, versionId, [item]))[0]
    }

    // An old address's key follows from the old path, so it can be found by key.
    const oldAddress = await items(db).findOne({
      versionId,
      kind: 'oldAddress',
      key: path.slice(1).replaceAll('/', '-'),
      'data.from': path
    })

    return oldAddress && { redirectTo: oldAddress.data.to }
  })
}

/** Where a media path of the active version is stored. */
export async function findActiveMediaFile(db, path) {
  return withActiveVersion(db, async (versionId) => {
    const file = await mediaFiles(db).findOne({ versionId, path })
    return file && toMediaFile(file)
  })
}

async function withActiveVersion(db, read) {
  const version = await findActiveContentVersion(db)
  return version ? read(version.id) : null
}

/**
 * Adds to each item a `media` map, from each media path its data uses to the file's address on
 * the frontend, so a page needs no call per file.
 */
async function withMedia(db, versionId, found) {
  const pathsByItem = found.map((item) => mediaPathsIn(item.data))
  const allPaths = [...new Set(pathsByItem.flat())]

  const files =
    allPaths.length === 0
      ? []
      : await mediaFiles(db)
          .find({ versionId, path: { $in: allPaths } })
          .toArray()
  const addressOf = new Map(files.map((file) => [file.path, `/${file.key}`]))

  return found.map((item, index) => {
    const media = Object.fromEntries(
      pathsByItem[index]
        .filter((path) => addressOf.has(path))
        .map((path) => [path, addressOf.get(path)])
    )
    return toItem(versionId, item, media)
  })
}

function mediaPathsIn(value) {
  if (typeof value === 'string') {
    return value.startsWith('media/') ? [value] : []
  }
  if (value && typeof value === 'object') {
    return Object.values(value).flatMap(mediaPathsIn)
  }
  return []
}

function toItem(versionId, { kind, key, path, order, data }, media) {
  return {
    version: versionId,
    kind,
    key,
    ...(path !== undefined && { path }),
    ...(order !== undefined && { order }),
    data,
    media
  }
}

function toMediaFile({ path, key, contentType, size }) {
  return { path, key, contentType, size }
}
