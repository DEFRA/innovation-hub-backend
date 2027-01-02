import { createHash } from 'node:crypto'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import Joi from 'joi'
import yauzl from 'yauzl'

import { mediaPath } from './kinds/fields.js'
import { validateItem } from './kinds/index.js'
import { CardPlacementError } from './compose-cards.js'

/**
 * Reads a content package and checks all of it before anything is written, as the package
 * format says: the entries, `package.json`, every item, and the media the items use. Every
 * problem is reported, up to a limit, each with a code, where it is and a message in plain words.
 *
 * A package is read from a zip, or, for the made-up fixtures, from a folder laid out the same way.
 */

export const knownFormatVersions = [1]

// Sizes count a megabyte as 1000 * 1000 bytes, as CDP's uploader does, so the package limit here
// and the one the uploader enforces read the same.
const megabyte = 1000 * 1000

export const limits = {
  packageSize: 100 * megabyte,
  totalSize: 1000 * megabyte,
  entries: 5000,
  jsonSize: 50 * megabyte,
  mediaFileSize: 50 * megabyte,
  reportedErrors: 200
}

export const mediaTypes = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  svg: 'image/svg+xml',
  webp: 'image/webp',
  mp4: 'video/mp4',
  vtt: 'text/vtt',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  md: 'text/markdown',
  html: 'text/html'
}

/** What an SVG must not hold, as it could run code in a reader's browser. */
export const unsafeSvg = [
  /<script[\s/>]/i,
  /<foreignObject[\s/>]/i,
  /\son[a-z]+\s*=/i,
  /javascript:/i
]

/** A package that cannot be opened at all, with the problem to report. */
export class PackageError extends Error {
  constructor(code, message) {
    super(message)
    this.problem = { code, where: 'package', message }
  }
}

/**
 * Opens a zip. Entries are listed first; their contents are read only when asked for, and never
 * beyond their stated size.
 */
export async function openZipPackage(filePath) {
  const { size } = await stat(filePath)
  if (size > limits.packageSize) {
    throw new PackageError(
      'PACKAGE_TOO_LARGE',
      `The package is larger than ${megabytes(limits.packageSize)}`
    )
  }

  let zip
  try {
    zip = await new Promise((resolve, reject) =>
      yauzl.open(
        filePath,
        { lazyEntries: true, autoClose: false, strictFileNames: true },
        (error, opened) => (error ? reject(error) : resolve(opened))
      )
    )
  } catch {
    throw new PackageError('PACKAGE_NOT_ZIP', 'The file is not a zip file')
  }

  const entries = new Map()
  try {
    await new Promise((resolve, reject) => {
      zip.on('entry', (entry) => {
        const mode = (entry.externalFileAttributes >>> 16) & 0o170000
        entries.set(entry.fileName, {
          size: entry.uncompressedSize,
          isFolder: entry.fileName.endsWith('/'),
          isLink: mode === 0o120000,
          entry
        })
        if (entries.size > limits.entries) {
          reject(new Error('too many entries'))
        } else {
          zip.readEntry()
        }
      })
      zip.on('end', resolve)
      zip.on('error', reject)
      zip.readEntry()
    })
  } catch (error) {
    zip.close()
    throw error.message === 'too many entries'
      ? new PackageError(
          'PACKAGE_TOO_MANY_FILES',
          `The package holds more than ${limits.entries} files`
        )
      : new PackageError(
          'PACKAGE_UNSAFE_ENTRY',
          'The zip has a file with an unsafe name, such as one starting with / or holding ..'
        )
  }

  return {
    entries,
    async read(name) {
      const stream = await new Promise((resolve, reject) =>
        zip.openReadStream(entries.get(name).entry, (error, opened) =>
          error ? reject(error) : resolve(opened)
        )
      )
      const chunks = []
      for await (const chunk of stream) chunks.push(chunk)
      return Buffer.concat(chunks)
    },
    close() {
      zip.close()
    }
  }
}

/** Opens a folder laid out like a package. Used for the made-up fixtures. */
export async function openFolderPackage(folder) {
  const entries = new Map()

  for (const found of await readdir(folder, {
    recursive: true,
    withFileTypes: true
  })) {
    if (found.isDirectory()) continue
    const fullPath = join(found.parentPath, found.name)
    const name = relative(folder, fullPath).split(sep).join('/')
    entries.set(name, {
      size: found.isFile() ? (await stat(fullPath)).size : 0,
      isFolder: false,
      isLink: found.isSymbolicLink(),
      fullPath
    })
  }

  return {
    entries,
    read: (name) => readFile(entries.get(name).fullPath),
    close() {}
  }
}

const manifestSchema = Joi.object({
  formatVersion: Joi.number().integer().required(),
  // A copy downloaded from the service was made from no snapshot
  snapshotCommit: Joi.string().pattern(/^[0-9a-f]{7,40}$/),
  deltaCommit: Joi.string().pattern(/^[0-9a-f]{7,40}$/),
  contentHash: Joi.string()
    .pattern(/^[0-9a-f]{64}$/)
    .required(),
  createdAt: Joi.string().isoDate().required()
})

const itemsFileSchema = Joi.object({
  items: Joi.array().items(Joi.object().unknown()).required()
})

/**
 * Checks a whole opened package. Returns the problems found (the first 200, and how many in all),
 * and, when there are none, what to load: the package's details, its items, and the media files
 * the items use. Given `compose`, which takes the package's items and answers `{ items, leftOut }`,
 * the items loaded are those it answers, and `leftOut` is given back with them.
 */
export async function checkPackage(source, { compose } = {}) {
  const problems = problemList()

  checkEntries(source, problems)

  const manifest = await readJson(source, 'package.json', problems)
  const itemsBuffer = await readEntry(source, 'items.json', problems)

  if (manifest) {
    const { error } = manifestSchema.validate(manifest, { abortEarly: false })
    for (const { message } of error?.details ?? []) {
      problems.add('PACKAGE_JSON_INVALID', 'package.json', message)
    }
    if (
      Number.isInteger(manifest.formatVersion) &&
      !knownFormatVersions.includes(manifest.formatVersion)
    ) {
      problems.add(
        'FORMAT_VERSION_UNKNOWN',
        'package.json',
        `This service reads format version ${knownFormatVersions.join(' or ')}, not ${manifest.formatVersion}`
      )
      return problems.result()
    }
  }

  let items = []
  if (itemsBuffer) {
    if (manifest?.contentHash && sha256(itemsBuffer) !== manifest.contentHash) {
      problems.add(
        'CONTENT_HASH_MISMATCH',
        'items.json',
        'items.json does not match the content hash in package.json'
      )
    }
    const parsed = parseJson(itemsBuffer, 'items.json', problems)
    const { error } = itemsFileSchema.validate(parsed ?? {})
    if (parsed && error) {
      problems.add('ITEMS_JSON_INVALID', 'items.json', error.message)
    } else if (parsed) {
      items = parsed.items
    }
  }

  checkItems(items, problems)

  // After card writing is switched on, the service's cards are composed in (research R3, R4), and
  // the result is checked as a package's items are, so the cards' own media must be in it too
  let leftOut
  let hiddenPaths
  if (compose && problems.count === 0) {
    try {
      ;({ items, leftOut, hiddenPaths } = compose(items))
      checkItems(items, problems)
    } catch (error) {
      if (!(error instanceof CardPlacementError)) throw error
      problems.add('CARD_NOT_PLACED', 'cards', error.message)
    }
  }

  const media = await checkMedia(source, items, problems)
  checkOldAddresses(items, problems, hiddenPaths)

  if (problems.count > 0) {
    return problems.result()
  }

  const used = new Set(media.map(({ path }) => path))
  const unusedMedia = [...source.entries.keys()]
    .filter((name) => name.startsWith('media/') && !used.has(name))
    .sort()

  return {
    ...problems.result(),
    manifest,
    items,
    media,
    unusedMedia,
    summary: summarise(items, media, unusedMedia),
    ...(leftOut && { leftOut })
  }
}

function checkEntries(source, problems) {
  let total = 0

  for (const [name, { size, isFolder, isLink }] of source.entries) {
    total += size
    if (isFolder) {
      problems.add(
        'PACKAGE_FOLDER_ENTRY',
        name,
        'The zip has a folder entry; a package holds files only'
      )
    } else if (isLink) {
      problems.add(
        'PACKAGE_LINK_ENTRY',
        name,
        'The zip has a link; links are not allowed'
      )
    } else if (
      name !== 'package.json' &&
      name !== 'items.json' &&
      mediaPath.validate(name).error
    ) {
      problems.add(
        'PACKAGE_ENTRY_NOT_ALLOWED',
        name,
        'A package holds only package.json, items.json and files under media/'
      )
    }
  }

  if (total > limits.totalSize) {
    problems.add(
      'PACKAGE_TOO_LARGE',
      'package',
      `The files in the package add up to more than ${megabytes(limits.totalSize)}`
    )
  }
}

async function readEntry(source, name, problems) {
  const entry = source.entries.get(name)

  if (!entry || entry.isFolder || entry.isLink) {
    problems.add('PACKAGE_FILE_MISSING', name, `The package has no ${name}`)
    return null
  }
  if (entry.size > limits.jsonSize) {
    problems.add(
      'PACKAGE_FILE_TOO_LARGE',
      name,
      `${name} is larger than ${megabytes(limits.jsonSize)}`
    )
    return null
  }

  return source.read(name)
}

async function readJson(source, name, problems) {
  const buffer = await readEntry(source, name, problems)
  return buffer && parseJson(buffer, name, problems)
}

function parseJson(buffer, name, problems) {
  try {
    return JSON.parse(buffer.toString('utf8'))
  } catch {
    problems.add('PACKAGE_JSON_UNREADABLE', name, `${name} is not valid JSON`)
    return null
  }
}

function checkItems(items, problems) {
  const keys = new Set()
  const paths = new Map()

  items.forEach((item, index) => {
    const where = whereIs(item, index)

    for (const { message } of validateItem(item)) {
      problems.add('ITEM_INVALID', where, message)
    }

    const id = `${item.kind} ${item.key}`
    if (keys.has(id)) {
      problems.add(
        'ITEM_DUPLICATE_KEY',
        where,
        'Another item has this kind and key'
      )
    }
    keys.add(id)

    if (typeof item.path === 'string') {
      if (paths.has(item.path)) {
        problems.add(
          'ITEM_DUPLICATE_PATH',
          where,
          `${paths.get(item.path)} has the same path`
        )
      } else {
        paths.set(item.path, where)
      }
    }
  })
}

async function checkMedia(source, items, problems) {
  const usedBy = new Map()
  items.forEach((item, index) => {
    for (const path of mediaPathsIn(item.data)) {
      if (!usedBy.has(path)) usedBy.set(path, whereIs(item, index))
    }
  })

  const media = []
  for (const [path, where] of [...usedBy].sort(([a], [b]) =>
    a.localeCompare(b)
  )) {
    const entry = source.entries.get(path)
    if (!entry || entry.isFolder || entry.isLink) {
      problems.add('MEDIA_MISSING', where, `${path} is not in the package`)
      continue
    }

    const extension = path.split('.').pop().toLowerCase()
    const contentType = path.includes('.') ? mediaTypes[extension] : undefined
    if (!contentType) {
      problems.add(
        'MEDIA_TYPE_NOT_ALLOWED',
        path,
        'This type of file is not allowed: use an image, MP4 video, captions or an allowed download'
      )
      continue
    }
    if (entry.size > limits.mediaFileSize) {
      problems.add(
        'MEDIA_TOO_LARGE',
        path,
        `The file is larger than ${megabytes(limits.mediaFileSize)}`
      )
      continue
    }
    if (contentType === 'image/svg+xml') {
      const svg = (await source.read(path)).toString('utf8')
      if (unsafeSvg.some((pattern) => pattern.test(svg))) {
        problems.add(
          'MEDIA_UNSAFE_SVG',
          path,
          'The SVG holds a script, an event handler, foreignObject or a javascript: link'
        )
        continue
      }
    }

    media.push({ path, size: entry.size, contentType })
  }

  return media
}

/**
 * Each old address must not be a current path, and must lead to one: an item's, or a hidden
 * card's, which keeps its address while hidden, so the old one shows "Page not found" until the
 * card is shown again.
 */
function checkOldAddresses(items, problems, hiddenPaths = new Set()) {
  const paths = new Set(
    items.map(({ path }) => path).filter((path) => typeof path === 'string')
  )

  items.forEach((item, index) => {
    if (item.kind !== 'oldAddress' || !item.data) return
    const where = whereIs(item, index)
    const { from, to } = item.data

    if (paths.has(from)) {
      problems.add(
        'OLD_ADDRESS_CLASHES',
        where,
        `${from} is the path of a current item, so it cannot be an old address`
      )
    }
    if (to && !paths.has(to) && !hiddenPaths.has(to)) {
      problems.add(
        'OLD_ADDRESS_LEADS_NOWHERE',
        where,
        `${to} is not the path of any item in the package`
      )
    }
  })
}

/**
 * The checks an import runs on its items, for a version built from another one, such as a
 * publish, whose media are already stored: every media path the items use must be one of
 * `mediaPaths`. Old addresses may lead to `hiddenPaths`, the hidden cards'. Returns
 * `{ errorCount, errors }`.
 */
export function checkVersionItems(items, mediaPaths, { hiddenPaths } = {}) {
  const problems = problemList()

  checkItems(items, problems)
  items.forEach((item, index) => {
    for (const path of mediaPathsIn(item.data)) {
      if (!mediaPaths.has(path)) {
        problems.add(
          'MEDIA_MISSING',
          whereIs(item, index),
          `${path} is not in the content version`
        )
      }
    }
  })
  checkOldAddresses(items, problems, hiddenPaths)

  return problems.result()
}

/** Media paths used anywhere in an item's data. */
export function mediaPathsIn(value) {
  if (typeof value === 'string') {
    return value.startsWith('media/') ? [value] : []
  }
  if (value && typeof value === 'object') {
    return Object.values(value).flatMap(mediaPathsIn)
  }
  return []
}

function summarise(items, media, unusedMedia) {
  const counts = {}
  for (const { kind } of items) counts[kind] = (counts[kind] ?? 0) + 1
  return { items: counts, media: media.length, unusedMedia }
}

function problemList() {
  const listed = []
  let count = 0

  return {
    get count() {
      return count
    },
    add(code, where, message) {
      count += 1
      if (listed.length < limits.reportedErrors) {
        listed.push({ code, where, message })
      }
    },
    result() {
      return { errors: listed, errorCount: count }
    }
  }
}

function whereIs(item, index) {
  return typeof item?.kind === 'string' && typeof item?.key === 'string'
    ? `${item.kind} ${item.key}`
    : `item ${index + 1}`
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

function megabytes(bytes) {
  return `${bytes / megabyte} MB`
}
