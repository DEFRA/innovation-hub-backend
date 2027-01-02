import { createHash } from 'node:crypto'
import { extname } from 'node:path'
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client
} from '@aws-sdk/client-s3'

import { config } from '#/config.js'

/**
 * The media bucket. Media files are kept under `media/`, each once, at a key made from its
 * contents, so a file's address never changes while any kept version uses it. Content packages
 * uploaded through CDP's uploader arrive under `imports/`. Only the backend writes to the bucket.
 */

const mediaPrefix = 'media/'
const importsPrefix = 'imports/'
const deleteBatchSize = 1000

/** The S3 client. In CDP it uses the service's own AWS role; locally, the S3 emulator. */
export function createS3Client({ cdpEnvironment, region, localEndpoint }) {
  if (cdpEnvironment === 'local') {
    return new S3Client({
      region,
      endpoint: localEndpoint,
      forcePathStyle: true,
      credentials: { accessKeyId: 'local', secretAccessKey: 'local' }
    })
  }

  return new S3Client({ region })
}

/** The key a media file is kept at: `media/<sha256>.<ext>`, from its contents and its path. */
export function mediaKey(contents, path) {
  const hash = createHash('sha256').update(contents).digest('hex')
  const extension = extname(path).toLowerCase()

  return `${mediaPrefix}${hash}${extension}`
}

export function createMediaStore({ client, bucket }) {
  return {
    /**
     * Writes a media file at its key, unless a file is already there: the key is made from the
     * contents, so the file there is the same. Returns whether it wrote.
     */
    async putMediaFile({ key, contents, contentType }) {
      if (!key.startsWith(mediaPrefix)) {
        throw new Error(`Media files are kept under ${mediaPrefix}: ${key}`)
      }

      if (await exists(client, bucket, key)) {
        return { written: false }
      }

      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: contents,
          ContentType: contentType
        })
      )
      return { written: true }
    },

    /** Reads an uploaded file, such as a content package, as a stream. */
    async readPackage(key) {
      if (!key.startsWith(importsPrefix)) {
        throw new Error(
          `Content packages arrive under ${importsPrefix}: ${key}`
        )
      }

      const { Body } = await client.send(
        new GetObjectCommand({ Bucket: bucket, Key: key })
      )
      return Body
    },

    /** Reads a media file as a stream, such as a drawing for an editor to choose from. */
    async readMediaFile(key) {
      if (!key.startsWith(mediaPrefix)) {
        throw new Error(`Media files are kept under ${mediaPrefix}: ${key}`)
      }

      const { Body } = await client.send(
        new GetObjectCommand({ Bucket: bucket, Key: key })
      )
      return Body
    },

    /** Deletes keys, in batches S3 accepts. Throws if any could not be deleted. */
    async deleteKeys(keys) {
      for (let start = 0; start < keys.length; start += deleteBatchSize) {
        const batch = keys.slice(start, start + deleteBatchSize)
        const { Errors = [] } = await client.send(
          new DeleteObjectsCommand({
            Bucket: bucket,
            Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true }
          })
        )

        if (Errors.length > 0) {
          throw new Error(
            `Could not delete ${Errors.length} of ${batch.length} keys: ${Errors[0].Code}`
          )
        }
      }
    }
  }
}

async function exists(client, bucket, key) {
  try {
    await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }))
    return true
  } catch (error) {
    if (error.name === 'NotFound' || error.$metadata?.httpStatusCode === 404) {
      return false
    }
    throw error
  }
}

let mediaStore

/** The service's media store, set up from config on first use. */
export function getMediaStore() {
  mediaStore ??= createMediaStore({
    client: createS3Client({
      cdpEnvironment: config.get('cdpEnvironment'),
      region: config.get('media.region'),
      localEndpoint: config.get('media.localEndpoint')
    }),
    bucket: config.get('media.bucket')
  })

  return mediaStore
}
