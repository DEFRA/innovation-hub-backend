import { findActiveContentVersion } from './content-versions.js'
import { mediaPathsIn } from '#/content/package.js'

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
    const found = await findPath(db, versionId, path)
    return found?.item
      ? (await withMedia(db, versionId, [found.item]))[0]
      : found
  })
}

/**
 * Everything one page needs, from the active version in one go, so a page never mixes two
 * versions: the item at its address, if it has one, named items, and every item of some kinds.
 * Returns null when no version is active, and `{ notFound: true }` when the address is neither a
 * current nor an old one. `page`, an item the caller has composed, such as a card's preview,
 * takes the place of an address. `overlay` holds items that stand in for the version's own, such as
 * a draft's, and `files` any they use that the version does not have.
 */
export async function readActiveView(
  db,
  { path, named = [], kinds = [], page: given, overlay = [], files = [] }
) {
  const version = await findActiveContentVersion(db)
  if (!version) return null
  const versionId = version.id
  const about = { id: versionId, contentDate: version.contentDate }

  // A page given by the caller, such as a card's preview, stands in for one found at an address
  const found = given
    ? { item: given }
    : path === undefined
      ? {}
      : (findOverlaid(overlay, path) ?? (await findPath(db, versionId, path)))
  if (!found) return { notFound: true }
  if (found.redirectTo) return { version: about, redirectTo: found.redirectTo }

  const [namedFound, kindsFound] = await Promise.all([
    named.length === 0
      ? []
      : items(db)
          .find({
            versionId,
            $or: named.map(({ kind, key }) => ({ kind, key }))
          })
          .toArray(),
    kinds.length === 0
      ? []
      : items(db)
          .find({ versionId, kind: { $in: kinds } })
          .sort({ order: 1, key: 1 })
          .toArray()
  ])

  // A given page, and each item that stands in for one, is listed with its kind too, in its
  // place, as an item of the version would be
  const standIns = [...(given ? [given] : []), ...overlay]
  for (const item of standIns) {
    const at = namedFound.findIndex((each) => sameItem(each, item))
    if (at !== -1) namedFound[at] = item
  }
  const listed = standIns.filter(({ kind }) => kinds.includes(kind))
  if (listed.length > 0) {
    const others = kindsFound.filter(
      (item) => !listed.some((each) => sameItem(each, item))
    )
    kindsFound.splice(0, kindsFound.length, ...others, ...listed)
    // As the database sorts them: by order, those without one first, then by key
    kindsFound.sort(
      (a, b) =>
        (a.order ?? -Infinity) - (b.order ?? -Infinity) ||
        a.key.localeCompare(b.key)
    )
  }

  // One media lookup for the whole page
  const all = [
    ...(found.item ? [found.item] : []),
    ...namedFound,
    ...kindsFound
  ]
  const withAddresses = await withMedia(db, versionId, all, files)
  const [page] = found.item ? withAddresses.splice(0, 1) : []
  const namedItems = withAddresses.splice(0, namedFound.length)

  return {
    version: about,
    ...(page && { page }),
    items: Object.fromEntries(
      namedItems.map((item) => [`${item.kind}/${item.key}`, item])
    ),
    kinds: Object.fromEntries(
      kinds.map((kind) => [
        kind,
        withAddresses.filter((item) => item.kind === kind)
      ])
    )
  }
}

const sameItem = (a, b) => a.kind === b.kind && a.key === b.key

const findOverlaid = (overlay, path) => {
  const item = overlay.find((each) => each.path === path)
  return item && { item }
}

/** The item at an address in a version, `{ redirectTo }` for an old address, or null. */
async function findPath(db, versionId, path) {
  const item = await items(db).findOne({ versionId, path })
  if (item) return { item }

  // An old address's key follows from the old path, so it can be found by key.
  const oldAddress = await items(db).findOne({
    versionId,
    kind: 'oldAddress',
    key: path.slice(1).replaceAll('/', '-'),
    'data.from': path
  })

  return oldAddress ? { redirectTo: oldAddress.data.to } : null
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
async function withMedia(db, versionId, found, files = []) {
  const pathsByItem = found.map((item) => mediaPathsIn(item.data))
  const allPaths = [...new Set(pathsByItem.flat())]

  const held =
    allPaths.length === 0
      ? []
      : await mediaFiles(db)
          .find({ versionId, path: { $in: allPaths } })
          .toArray()
  const addressOf = new Map(
    [...held, ...files].map((file) => [file.path, `/${file.key}`])
  )

  return found.map((item, index) => {
    const media = Object.fromEntries(
      pathsByItem[index]
        .filter((path) => addressOf.has(path))
        .map((path) => [path, addressOf.get(path)])
    )
    return toItem(versionId, item, media)
  })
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
