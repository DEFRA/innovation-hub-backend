import { randomUUID } from 'node:crypto'
import { extname } from 'node:path'
import { imageSize } from 'image-size'

import { mediaKey } from '#/common/helpers/media-store.js'
import { limits, mediaTypes, unsafeSvg } from '#/content/package.js'
import {
  EntryRefused,
  draftAccepts,
  putFileInDraft
} from '#/services/pack-entries.js'
import { partsAccept, putFileInParts } from '#/services/playcards.js'

/**
 * Files editors upload for the pack (spec 006 research R7). CDP's uploader scans each and delivers
 * it under `imports/`; then its contents are checked against its name, it is kept under `media/`
 * at a path of its own, and it goes in the draft it was uploaded for.
 */
const uploads = (db) => db.collection('packUploads')
const files = (db) => db.collection('packFiles')

const keptFor = 24 * 60 * 60
export const maxFileSize = limits.mediaFileSize

/** Where the uploader sends the person next: a page of the admin service. */
const uploadedRedirect = '/pack/uploaded'

export async function createPackFileIndexes(db) {
  await uploads(db).createIndex({ at: 1 }, { expireAfterSeconds: keptFor })
  await files(db).createIndex({ key: 1 })
}

// A card's other parts are uploaded to by the card's ID, and an entry by its kind and key
const isCard = ({ kind }) => kind === 'experiment'

const noSuchUpload = () => new EntryRefused('No such upload', 404)

/** Starts an upload for one field: `target` is `{ path }`, or `{ path, index, part }` in prose. */
export async function startUpload(
  db,
  user,
  { entry, target },
  { uploader, now = new Date() }
) {
  const accepts = isCard(entry)
    ? await partsAccept(db, user, entry.key, target)
    : await draftAccepts(db, entry, target)
  const { uploadId, uploadUrl } = await uploader.initiate({
    redirect: uploadedRedirect,
    mimeTypes: [...new Set(accepts.map((extension) => mediaTypes[extension]))],
    maxFileSize
  })
  await uploads(db).insertOne({
    _id: uploadId,
    entry,
    target,
    accepts,
    status: 'waiting',
    by: user.oid,
    at: now
  })
  return { uploadId, uploadUrl, maxFileSize, accepts }
}

const toUpload = ({ _id, entry, target, accepts, status, message }) => ({
  id: _id,
  entry,
  target,
  accepts,
  status: status === 'checking' ? 'waiting' : status,
  ...(message && { message })
})

/**
 * An upload's state, for the person who started it. Once its scan is clean, the first reading
 * checks the file and puts it in the draft.
 */
export async function readUpload(
  db,
  user,
  id,
  { uploader, mediaStore, logger, now = new Date() }
) {
  const upload = await uploads(db).findOne({ _id: id, by: user.oid })
  if (!upload) throw noSuchUpload()
  if (upload.status !== 'waiting') return toUpload(upload)

  const { uploadStatus, file } = await uploader.getStatus(id)
  if (uploadStatus !== 'ready') return toUpload(upload)

  // One reading takes the file; any other waits for it
  const { matchedCount } = await uploads(db).updateOne(
    { _id: id, status: 'waiting' },
    { $set: { status: 'checking' } }
  )
  if (matchedCount === 0) return toUpload(upload)

  let ended
  try {
    await takeFile(db, user, upload, file, { mediaStore, logger, now })
    ended = { status: 'done' }
  } catch (error) {
    ended = {
      status: 'failed',
      message: error.statusCode
        ? error.message
        : 'The file could not be read. Try again'
    }
    if (!error.statusCode) logger.error(error, `Upload ${id} was not taken`)
  } finally {
    if (file?.s3Key?.startsWith('imports/')) {
      await mediaStore.deleteKeys([file.s3Key]).catch(() => {
        logger.warn(`Upload ${id}: the uploaded file could not be deleted`)
      })
    }
  }
  await uploads(db).updateOne({ _id: id }, { $set: ended })
  return toUpload({ ...upload, ...ended })
}

const refuse = (message) => {
  throw new EntryRefused(message, 400)
}

async function takeFile(db, user, upload, file, { mediaStore, logger, now }) {
  const { entry, target, accepts } = upload
  if (!file?.filename) refuse('Choose a file to upload')
  if (file.fileStatus !== 'complete' || file.hasError) {
    refuse(file.errorMessage ?? 'The file could not be uploaded')
  }
  if (!file.s3Key?.startsWith('imports/')) {
    refuse('The file was not put where uploads are read from')
  }

  const extension = extname(file.filename).slice(1).toLowerCase()
  if (!accepts.includes(extension)) {
    refuse(`The file must be one of: ${accepts.join(', ')}`)
  }
  const contents = await readAll(await mediaStore.readPackage(file.s3Key))
  const problem = fileProblem(contents, extension)
  if (problem) refuse(problem)

  const path = `media/uploads/${randomUUID()}.${extension}`
  const contentType = mediaTypes[extension]
  const key = mediaKey(contents, path)
  const size = imageTypes.includes(extension) ? sizeOf(contents) : {}
  await mediaStore.putMediaFile({ key, contents, contentType })
  await files(db).insertOne({
    _id: path,
    key,
    contentType,
    size: contents.length,
    ...size,
    name: file.filename.slice(0, 255),
    uploadedAt: now,
    uploadedBy: user.oid
  })

  const placed = { path, ...size }
  if (isCard(entry)) {
    await putFileInParts(db, user, entry.key, target, placed, { now, logger })
  } else {
    await putFileInDraft(db, user, entry, target, placed, { now })
  }
}

async function readAll(stream) {
  const chunks = []
  let size = 0
  for await (const chunk of stream) {
    size += chunk.length
    if (size > maxFileSize) refuse('The file is too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

const imageTypes = ['png', 'jpg', 'jpeg', 'webp', 'svg']

function sizeOf(contents) {
  try {
    const { width, height, orientation = 1 } = imageSize(contents)
    // A photo taken on its side is shown turned
    const [across, down] = orientation > 4 ? [height, width] : [width, height]
    return { width: Math.round(across), height: Math.round(down) }
  } catch {
    return refuse(
      'The size of the image could not be read. Save it again and retry'
    )
  }
}

const startsWith = (contents, bytes, at = 0) =>
  contents.subarray(at, at + bytes.length).equals(Buffer.from(bytes))

const isText = (contents) => {
  try {
    return !new TextDecoder('utf-8', { fatal: true })
      .decode(contents)
      .includes('\0')
  } catch {
    return false
  }
}

const looksRight = {
  png: (contents) => startsWith(contents, [0x89, 0x50, 0x4e, 0x47]),
  jpg: (contents) => startsWith(contents, [0xff, 0xd8, 0xff]),
  webp: (contents) =>
    startsWith(contents, 'RIFF') && startsWith(contents, 'WEBP', 8),
  svg: (contents) => isText(contents) && /<svg[\s>]/.test(contents.toString()),
  mp4: (contents) => startsWith(contents, 'ftyp', 4),
  vtt: (contents) =>
    isText(contents) && /^\uFEFF?WEBVTT/.test(contents.toString()),
  pptx: (contents) => startsWith(contents, 'PK\u0003\u0004'),
  md: isText,
  html: isText
}
looksRight.jpeg = looksRight.jpg
looksRight.docx = looksRight.pptx

/** What is wrong with a file's contents, in plain words, if anything is. */
export function fileProblem(contents, extension) {
  if (contents.length === 0) return 'The file is empty'
  if (!looksRight[extension](contents)) {
    return `The file is named .${extension}, but it does not hold that type of file`
  }
  if (
    extension === 'svg' &&
    unsafeSvg.some((pattern) => pattern.test(contents.toString()))
  ) {
    return 'The drawing holds code that could run in a reader’s browser. Export it again as a plain SVG'
  }
  return null
}

/** A file an editor may look at: one of the active version, or an upload. */
export const findUploadedFile = (db, path) => files(db).findOne({ _id: path })
