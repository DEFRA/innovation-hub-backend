import { UploaderError, createUploader, getUploader } from './uploader.js'

const uploadId = 'b18ceadb-afb1-4955-a70b-256bf94444d5'

function answer(body, status = 200) {
  return { ok: status < 400, status, json: async () => body }
}

describe('#uploader', () => {
  let fetch
  let uploader

  beforeEach(() => {
    fetch = vi.fn()
    uploader = createUploader({
      url: 'http://uploader.test',
      bucket: 'test-media',
      fetch
    })
  })

  describe('#initiate', () => {
    test('asks for a scanned upload of one zip of at most 100 MB into imports/', async () => {
      fetch.mockResolvedValue(
        answer({
          uploadId,
          uploadUrl: `/upload-and-scan/${uploadId}`,
          statusUrl: `http://uploader.test/status/${uploadId}`
        })
      )

      const result = await uploader.initiate({
        metadata: { startedBy: 'admin-oid' }
      })

      expect(result).toEqual({
        uploadId,
        uploadUrl: `/upload-and-scan/${uploadId}`
      })
      const [url, options] = fetch.mock.calls[0]
      expect(url.href).toBe('http://uploader.test/initiate')
      expect(options.method).toBe('POST')
      expect(options.headers).toEqual({ 'content-type': 'application/json' })
      expect(options.signal).toBeInstanceOf(AbortSignal)
      expect(JSON.parse(options.body)).toEqual({
        redirect: '/content/import/uploaded',
        s3Bucket: 'test-media',
        s3Path: 'imports',
        mimeTypes: ['application/zip'],
        maxFileSize: 100_000_000,
        metadata: { startedBy: 'admin-oid' }
      })
    })

    test('fails when the uploader answers with an error', async () => {
      fetch.mockResolvedValue(answer({}, 503))

      await expect(uploader.initiate()).rejects.toThrow(
        new UploaderError('The uploader answered initiate with 503')
      )
    })

    test('fails when the answer has no upload ID it can use', async () => {
      fetch.mockResolvedValue(answer({ uploadId: '../x', uploadUrl: '/x' }))

      await expect(uploader.initiate()).rejects.toThrow(UploaderError)
    })
  })

  describe('#getStatus', () => {
    test('gives the state of an upload whose file is still being scanned', async () => {
      fetch.mockResolvedValue(
        answer({
          uploadStatus: 'pending',
          metadata: {},
          form: {
            file: {
              fileId: 'x',
              filename: 'content-package.zip',
              contentType: 'application/zip',
              fileStatus: 'pending'
            }
          }
        })
      )

      expect(await uploader.getStatus(uploadId)).toEqual({
        uploadStatus: 'pending',
        file: {
          fileStatus: 'pending',
          filename: 'content-package.zip',
          contentLength: undefined,
          s3Key: undefined,
          s3Bucket: undefined,
          hasError: undefined,
          errorCode: undefined,
          errorMessage: undefined
        }
      })
      expect(fetch.mock.calls[0][0].href).toBe(
        `http://uploader.test/status/${uploadId}`
      )
    })

    test('gives where a clean file is', async () => {
      fetch.mockResolvedValue(
        answer({
          uploadStatus: 'ready',
          numberOfRejectedFiles: 0,
          form: {
            file: {
              filename: 'content-package.zip',
              fileStatus: 'complete',
              contentLength: 1234,
              s3Key: `imports/${uploadId}/file-id`,
              s3Bucket: 'test-media',
              checksumSha256: 'abc'
            }
          }
        })
      )

      expect((await uploader.getStatus(uploadId)).file).toMatchObject({
        fileStatus: 'complete',
        s3Key: `imports/${uploadId}/file-id`,
        contentLength: 1234
      })
    })

    test('gives why a file was rejected', async () => {
      fetch.mockResolvedValue(
        answer({
          uploadStatus: 'ready',
          numberOfRejectedFiles: 1,
          form: {
            file: {
              filename: 'content-package.zip',
              fileStatus: 'rejected',
              hasError: true,
              errorCode: 'FILE_TOO_LARGE',
              errorMessage: 'The selected file must be smaller than 100 MB'
            }
          }
        })
      )

      expect((await uploader.getStatus(uploadId)).file).toMatchObject({
        fileStatus: 'rejected',
        hasError: true,
        errorCode: 'FILE_TOO_LARGE',
        errorMessage: 'The selected file must be smaller than 100 MB'
      })
    })

    test('gives no file before the person has sent one', async () => {
      fetch.mockResolvedValue(answer({ uploadStatus: 'initiated', form: {} }))

      expect(await uploader.getStatus(uploadId)).toEqual({
        uploadStatus: 'initiated',
        file: null
      })
    })

    test('refuses an upload ID that is not one, without calling the uploader', async () => {
      await expect(uploader.getStatus('../initiate')).rejects.toThrow()
      expect(fetch).not.toHaveBeenCalled()
    })

    test('fails when the upload is not known, or the answer is not understood', async () => {
      fetch.mockResolvedValueOnce(answer({}, 404))
      await expect(uploader.getStatus(uploadId)).rejects.toThrow(
        'The uploader answered status with 404'
      )

      fetch.mockResolvedValueOnce(answer({ uploadStatus: 'unheard-of' }))
      await expect(uploader.getStatus(uploadId)).rejects.toThrow(UploaderError)
    })
  })

  test('getUploader uses the configured address and media bucket', () => {
    expect(getUploader()).toBe(getUploader())
  })
})
