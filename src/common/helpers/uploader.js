import Joi from 'joi'

import { config } from '#/config.js'
import { limits } from '#/content/package.js'

/**
 * Talks to CDP's uploader, which takes an uploaded file, scans it for viruses and puts
 * it in the media bucket under `imports/`. Only the backend calls `/initiate`, as CDP asks; the
 * admin service's form posts the file to the returned `uploadUrl` on its own address.
 */

/** Where the uploader sends the person once it has the file: a page of the admin service. */
export const uploadedRedirect = '/content/import/uploaded'

/** The name of the file field in the admin service's upload form. */
export const fileField = 'file'

const timeout = 10_000

const uploadId = Joi.string().guid().required()

const initiated = Joi.object({
  uploadId,
  uploadUrl: Joi.string().required(),
  statusUrl: Joi.string()
}).unknown()

const status = Joi.object({
  uploadStatus: Joi.string().valid('initiated', 'pending', 'ready').required(),
  form: Joi.object().unknown(),
  numberOfRejectedFiles: Joi.number()
}).unknown()

export class UploaderError extends Error {}

export function createUploader({ url, bucket, fetch = globalThis.fetch }) {
  async function call(path, options) {
    const response = await fetch(new URL(path, url), {
      ...options,
      signal: AbortSignal.timeout(timeout)
    })
    if (!response.ok) {
      throw new UploaderError(
        `The uploader answered ${path.split('/')[1]} with ${response.status}`
      )
    }
    return response.json()
  }

  return {
    /**
     * Starts an upload of one file: a content package, unless told what it may be and where the
     * person goes next. Returns `{ uploadId, uploadUrl }`.
     */
    async initiate({
      redirect = uploadedRedirect,
      mimeTypes = ['application/zip'],
      maxFileSize = limits.packageSize,
      metadata = {}
    } = {}) {
      const body = await call('/initiate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          redirect,
          s3Bucket: bucket,
          s3Path: 'imports',
          mimeTypes,
          maxFileSize,
          metadata
        })
      })

      const { value, error } = initiated.validate(body)
      if (error) {
        throw new UploaderError(
          `The uploader's answer to initiate was not understood: ${error.message}`
        )
      }
      return { uploadId: value.uploadId, uploadUrl: value.uploadUrl }
    },

    /**
     * The state of an upload: `uploadStatus` (`initiated`, `pending` or `ready`), and the file's
     * details once the uploader has it: `fileStatus`, `filename`, `contentLength`, `s3Key`, and
     * `errorCode` and `errorMessage` when it was rejected.
     */
    async getStatus(id) {
      Joi.assert(id, uploadId)

      const { value, error } = status.validate(await call(`/status/${id}`))
      if (error) {
        throw new UploaderError(
          `The uploader's answer to status was not understood: ${error.message}`
        )
      }
      return {
        uploadStatus: value.uploadStatus,
        file: fileDetails(value.form?.[fileField])
      }
    }
  }
}

function fileDetails(file) {
  if (!file || typeof file !== 'object' || Array.isArray(file)) {
    return null
  }
  const {
    fileStatus,
    filename,
    contentLength,
    s3Key,
    s3Bucket,
    hasError,
    errorCode,
    errorMessage
  } = file
  return {
    fileStatus,
    filename,
    contentLength,
    s3Key,
    s3Bucket,
    hasError,
    errorCode,
    errorMessage
  }
}

let uploader

export function getUploader() {
  uploader ??= createUploader({
    url: config.get('uploader.url'),
    bucket: config.get('media.bucket')
  })
  return uploader
}
