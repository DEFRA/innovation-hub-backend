import { Readable } from 'node:stream'
import Hapi from '@hapi/hapi'
import { MongoClient } from 'mongodb'
import { LockManager } from 'mongo-locks'

import { contentImports } from './content-imports.js'
import { getMediaStore } from '#/common/helpers/media-store.js'
import { UploaderError, getUploader } from '#/common/helpers/uploader.js'
import { roles, userToken } from '#/plugins/user-token.js'
import { prepareContentImports } from '#/services/content-imports.js'
import { prepareContentItems } from '#/services/content-items.js'
import {
  findActiveContentVersion,
  prepareContentVersions
} from '#/services/content-versions.js'
import { packageFiles, zipOf } from '#/common/test-helpers/content-package.js'
import {
  audience,
  issuer,
  makeToken,
  startJwksServer,
  userTokenHeader
} from '#/common/test-helpers/user-tokens.js'

vi.mock('@defra/cdp-auditing', () => ({ audit: vi.fn() }))

// Stand-ins for CDP's uploader and the media bucket.
vi.mock('#/common/helpers/uploader.js', async (importOriginal) => {
  const uploader = { initiate: vi.fn(), getStatus: vi.fn() }
  return { ...(await importOriginal()), getUploader: () => uploader }
})
vi.mock('#/common/helpers/media-store.js', async (importOriginal) => {
  const store = {
    readPackage: vi.fn(),
    putMediaFile: vi.fn(async () => ({ written: true })),
    deleteKeys: vi.fn(async () => {})
  }
  return { ...(await importOriginal()), getMediaStore: () => store }
})

const uploadId = 'b18ceadb-afb1-4955-a70b-256bf94444d5'
const otherUploadId = '7a1d3c5e-2f4b-4c8d-9e6f-0a1b2c3d4e5f'
const adminOid = '00000000-0000-4000-8000-000000000002'
const admin = userTokenHeader(
  makeToken({ oid: adminOid, roles: [roles.reader, roles.admin] })
)
const reader = userTokenHeader(makeToken())

const scanned = (file) => ({ uploadStatus: 'ready', file })
const cleanFile = {
  fileStatus: 'complete',
  filename: 'content-package.zip',
  contentLength: 1234,
  s3Key: `imports/${uploadId}/file-id`,
  hasError: false
}

describe('content import routes', () => {
  let client
  let db
  let jwksServer
  let server
  const uploader = getUploader()
  const mediaStore = getMediaStore()

  beforeAll(async () => {
    client = await MongoClient.connect(globalThis.__MONGO_URI__)
    db = client.db('content-import-routes-test')
    const locker = new LockManager(db.collection('mongo-locks'))
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }

    const jwks = await startJwksServer()
    jwksServer = jwks.server

    // The service token is checked by the server's default strategy, tested in
    // service-auth.test.js; here the routes run without it.
    server = Hapi.server()
    await server.register({
      plugin: userToken.plugin,
      options: { issuer, audience, jwksUri: jwks.jwksUri }
    })
    server.decorate('server', 'logger', logger)
    server.decorate('request', 'db', () => db, { apply: true })
    server.decorate('request', 'locker', () => locker, { apply: true })
    server.decorate('request', 'logger', logger)
    server.route(contentImports)
    await server.initialize()
  })

  beforeEach(async () => {
    await db.dropDatabase()
    await prepareContentVersions(db)
    await prepareContentItems(db)
    await prepareContentImports(db)
    uploader.initiate.mockResolvedValue({
      uploadId,
      uploadUrl: `/upload-and-scan/${uploadId}`
    })
    uploader.getStatus.mockResolvedValue(scanned(cleanFile))
    mediaStore.readPackage.mockImplementation(async () =>
      Readable.from([await zipOf(packageFiles())])
    )
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
    await jwksServer.stop({ timeout: 0 })
    await client.close()
  })

  const request = (method, url, headers = admin) =>
    server.inject({ method, url, headers })
  const startUpload = (headers) => request('POST', '/content/imports', headers)
  const readImport = (id = uploadId) => request('GET', `/content/imports/${id}`)
  const start = (id = uploadId, headers) =>
    request('POST', `/content/imports/${id}/start`, headers)
  const importRecord = () =>
    db.collection('contentImports').findOne({ _id: uploadId })

  async function readyImport() {
    await startUpload()
    await readImport()
  }

  describe('POST /content/imports', () => {
    test('starts an upload and records the import', async () => {
      const response = await startUpload()

      expect(response.statusCode).toBe(201)
      expect(response.result).toEqual({
        importId: uploadId,
        uploadUrl: `/upload-and-scan/${uploadId}`,
        maxFileSize: 100_000_000
      })
      expect(await importRecord()).toMatchObject({
        status: 'waiting-for-scan',
        startedBy: adminOid
      })
    })

    test('409 while another import is open, without asking the uploader', async () => {
      await startUpload()
      uploader.initiate.mockClear()

      const response = await startUpload()

      expect(response.statusCode).toBe(409)
      expect(uploader.initiate).not.toHaveBeenCalled()
    })

    test('502 when the uploader cannot be reached, recording nothing', async () => {
      uploader.initiate.mockRejectedValueOnce(new UploaderError('down'))

      expect((await startUpload()).statusCode).toBe(502)
      expect(await db.collection('contentImports').countDocuments()).toBe(0)
    })
  })

  describe('GET /content/imports/{importId}', () => {
    test('while the scan runs, says it is waiting', async () => {
      await startUpload()
      uploader.getStatus.mockResolvedValueOnce({
        uploadStatus: 'pending',
        file: { fileStatus: 'pending', filename: 'content-package.zip' }
      })

      const response = await readImport()

      expect(response.statusCode).toBe(200)
      expect(response.result).toMatchObject({ status: 'waiting-for-scan' })
    })

    test('records a clean file as ready, and never starts the import', async () => {
      await startUpload()

      const response = await readImport()

      expect(response.result).toMatchObject({
        id: uploadId,
        status: 'ready',
        fileName: 'content-package.zip'
      })
      expect(await importRecord()).toMatchObject({ s3Key: cleanFile.s3Key })
      expect(mediaStore.readPackage).not.toHaveBeenCalled()
    })

    test("fails the import with the uploader's message when the file is rejected", async () => {
      await startUpload()
      uploader.getStatus.mockResolvedValueOnce(
        scanned({
          fileStatus: 'rejected',
          filename: 'virus.zip',
          hasError: true,
          errorCode: 'VIRUS_FOUND',
          errorMessage: 'The selected file contains a virus'
        })
      )

      const response = await readImport()

      expect(response.result).toMatchObject({
        status: 'failed',
        fileName: 'virus.zip',
        errors: [
          {
            code: 'VIRUS_FOUND',
            where: 'package',
            message: 'The selected file contains a virus'
          }
        ]
      })
    })

    test('fails the import when no file was sent', async () => {
      await startUpload()
      uploader.getStatus.mockResolvedValueOnce(scanned(null))

      expect((await readImport()).result).toMatchObject({
        status: 'failed',
        errors: [expect.objectContaining({ code: 'FILE_MISSING' })]
      })
    })

    test('fails the import when the file is not under imports/', async () => {
      await startUpload()
      uploader.getStatus.mockResolvedValueOnce(
        scanned({ ...cleanFile, s3Key: 'media/elsewhere.zip' })
      )

      expect((await readImport()).result).toMatchObject({
        status: 'failed',
        errors: [expect.objectContaining({ code: 'FILE_MISPLACED' })]
      })
    })

    test('does not ask the uploader again once the scan is done', async () => {
      await readyImport()
      uploader.getStatus.mockClear()

      await readImport()

      expect(uploader.getStatus).not.toHaveBeenCalled()
    })

    test('502 when the uploader cannot be reached, changing nothing', async () => {
      await startUpload()
      uploader.getStatus.mockRejectedValueOnce(new Error('timed out'))

      expect((await readImport()).statusCode).toBe(502)
      expect((await importRecord()).status).toBe('waiting-for-scan')
    })

    test('404 for an import that does not exist, and 400 for one that cannot', async () => {
      expect((await readImport(otherUploadId)).statusCode).toBe(404)
      expect((await readImport('not-an-id')).statusCode).toBe(400)
    })
  })

  describe('POST /content/imports/{importId}/start', () => {
    test('starts a ready import, which loads the package as the active version', async () => {
      await readyImport()

      const response = await start()

      expect(response.statusCode).toBe(202)
      await vi.waitFor(async () =>
        expect((await importRecord()).status).toBe('complete')
      )
      expect(await findActiveContentVersion(db)).toMatchObject({
        source: 'import',
        counts: { page: 2, oldAddress: 1, media: 2 }
      })
    })

    test('409 for an import that is not ready, changing nothing', async () => {
      await startUpload()

      expect((await start()).statusCode).toBe(409)
      expect((await importRecord()).status).toBe('waiting-for-scan')
    })

    test('409 while another import is running', async () => {
      await readyImport()
      const running = await new LockManager(db.collection('mongo-locks')).lock(
        'content-import'
      )

      expect((await start()).statusCode).toBe(409)
      expect((await importRecord()).status).toBe('ready')
      await running.free()
    })

    test('a failure during the run is recorded on the import', async () => {
      await readyImport()
      mediaStore.readPackage.mockRejectedValueOnce(new Error('NoSuchKey'))

      expect((await start()).statusCode).toBe(202)
      await vi.waitFor(async () =>
        expect((await importRecord()).status).toBe('failed')
      )
      expect(await findActiveContentVersion(db)).toBeNull()
    })

    test('404 for an import that does not exist', async () => {
      expect((await start(otherUploadId)).statusCode).toBe(404)
    })
  })

  describe('who may use them', () => {
    test('GET /content/imports lists imports for an admin', async () => {
      await startUpload()

      const response = await request('GET', '/content/imports')

      expect(response.statusCode).toBe(200)
      expect(response.result.map(({ id }) => id)).toEqual([uploadId])
    })

    test.each([
      ['POST', '/content/imports'],
      ['GET', '/content/imports'],
      ['GET', `/content/imports/${uploadId}`],
      ['POST', `/content/imports/${uploadId}/start`]
    ])(
      '%s %s: 401 without a user token and 403 for a reader, writing nothing',
      async (method, url) => {
        await readyImport()
        const before = await importRecord()
        uploader.initiate.mockClear()
        uploader.getStatus.mockClear()

        expect((await request(method, url, {})).statusCode).toBe(401)
        expect((await request(method, url, reader)).statusCode).toBe(403)

        expect(await importRecord()).toEqual(before)
        expect(await db.collection('contentImports').countDocuments()).toBe(1)
        expect(uploader.initiate).not.toHaveBeenCalled()
        expect(uploader.getStatus).not.toHaveBeenCalled()
      }
    )
  })
})
