import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { audit } from '@defra/cdp-auditing'
import { MongoClient } from 'mongodb'
import { LockManager } from 'mongo-locks'

import {
  ImportRefused,
  abandonedAfter,
  createImport,
  failImport,
  findImport,
  listImports,
  markImportReady,
  prepareContentImports,
  runImport
} from './content-imports.js'
import { findActiveItem, prepareContentItems } from './content-items.js'
import {
  activateContentVersion,
  completeContentVersion,
  createContentVersion,
  findActiveContentVersion,
  prepareContentVersions
} from './content-versions.js'
import {
  madeUpItems,
  packageFiles,
  zipOf
} from '#/common/test-helpers/content-package.js'
import { switchAuthoringOn } from './authoring-switch.js'
import { seedFixtures } from './seed-fixtures.js'

vi.mock('@defra/cdp-auditing', () => ({ audit: vi.fn() }))

// A stand-in media store, in memory.
function fakeMediaStore(packages = {}) {
  const stored = new Map()
  const deleted = []
  return {
    stored,
    deleted,
    readPackage: vi.fn(async (key) => Readable.from([packages[key]])),
    putMediaFile: vi.fn(async ({ key, contents }) => {
      const written = !stored.has(key)
      stored.set(key, contents)
      return { written }
    }),
    deleteKeys: vi.fn(async (keys) => deleted.push(...keys))
  }
}

describe('content imports', () => {
  let client
  let db
  let locker
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
  const admin = 'admin-oid'

  beforeAll(async () => {
    client = await MongoClient.connect(globalThis.__MONGO_URI__)
    db = client.db('content-imports-test')
  })

  beforeEach(async () => {
    await db.dropDatabase()
    await prepareContentVersions(db)
    await prepareContentItems(db)
    await prepareContentImports(db)
    locker = new LockManager(db.collection('mongo-locks'))
    audit.mockClear()
    logger.info.mockClear()
    logger.error.mockClear()
  })

  afterAll(async () => {
    await client.close()
  })

  const create = (id, now) =>
    createImport(db, { locker, logger, id, startedBy: admin, now })

  async function readyImport(id, files = packageFiles()) {
    await create(id)
    await markImportReady(db, id, {
      s3Key: `imports/${id}/file`,
      fileName: 'content-package.zip',
      logger
    })
    return { [`imports/${id}/file`]: await zipOf(files) }
  }

  const run = (id, mediaStore) =>
    runImport(db, { locker, mediaStore, logger, id })

  async function seedActiveVersion() {
    await createContentVersion(db, { id: 'earlier', source: 'fixture' })
    await completeContentVersion(db, 'earlier')
    await activateContentVersion(db, 'earlier', { switchedBy: 'seed' })
  }

  describe('opening an import', () => {
    test('records a new import, waiting for its scan', async () => {
      await create('upload-1')

      expect(await findImport(db, 'upload-1')).toEqual({
        id: 'upload-1',
        status: 'waiting-for-scan',
        startedAt: expect.any(Date)
      })
    })

    test('refuses a second open import, and allows one once the first ends', async () => {
      await create('upload-1')

      await expect(create('upload-2')).rejects.toThrow(ImportRefused)

      await failImport(db, 'upload-1', {
        errors: [
          { code: 'FILE_REJECTED', where: 'package', message: 'A virus' }
        ],
        logger
      })
      await create('upload-2')
      expect((await findImport(db, 'upload-2')).status).toBe('waiting-for-scan')
    })

    test('fails an import left waiting for more than an hour, so it never blocks another', async () => {
      const longAgo = new Date(Date.now() - abandonedAfter - 1000)
      await create('upload-1', longAgo)

      await create('upload-2')

      expect(await findImport(db, 'upload-1')).toMatchObject({
        status: 'failed',
        errors: [expect.objectContaining({ code: 'IMPORT_ABANDONED' })]
      })
      expect(audit).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'content-import',
          importId: 'upload-1',
          outcome: 'failed'
        })
      )
    })

    test('a rejected scan ends the import, with the file name and an audit event', async () => {
      await create('upload-1')

      await failImport(db, 'upload-1', {
        errors: [
          { code: 'FILE_REJECTED', where: 'package', message: 'A virus' }
        ],
        fileName: 'virus.zip',
        logger
      })

      expect(await findImport(db, 'upload-1')).toMatchObject({
        status: 'failed',
        fileName: 'virus.zip',
        errorCount: 1
      })
      expect(audit).toHaveBeenCalledWith({
        event: 'content-import',
        service: 'backend',
        oid: admin,
        importId: 'upload-1',
        fileName: 'virus.zip',
        outcome: 'failed',
        errorCount: 1
      })
    })

    test('lists recent imports, newest first', async () => {
      await create('upload-1', new Date('2026-01-01'))
      await failImport(db, 'upload-1', { errors: [], logger })
      await create('upload-2', new Date('2026-01-02'))

      expect((await listImports(db, { logger })).map(({ id }) => id)).toEqual([
        'upload-2',
        'upload-1'
      ])
    })

    test('listing imports fails one left waiting for more than an hour', async () => {
      await create('upload-1', new Date(Date.now() - abandonedAfter - 1000))

      const [listed] = await listImports(db, { logger })

      expect(listed).toMatchObject({
        id: 'upload-1',
        status: 'failed',
        errors: [expect.objectContaining({ code: 'IMPORT_ABANDONED' })]
      })
    })

    test('keeps imports for 90 days', async () => {
      const indexes = await db.collection('contentImports').indexes()

      expect(indexes).toContainEqual(
        expect.objectContaining({
          key: { startedAt: 1 },
          expireAfterSeconds: 90 * 24 * 60 * 60
        })
      )
    })
  })

  describe('running an import', () => {
    test('loads a valid package as a new active version', async () => {
      await seedActiveVersion()
      const mediaStore = fakeMediaStore(await readyImport('upload-1'))

      const result = await run('upload-1', mediaStore)

      expect(result).toMatchObject({
        id: 'upload-1',
        status: 'complete',
        fileName: 'content-package.zip',
        versionId: expect.any(String),
        summary: {
          items: { page: 2, oldAddress: 1 },
          media: 2,
          unusedMedia: ['media/images/unused.png']
        }
      })

      const active = await findActiveContentVersion(db)
      expect(active).toMatchObject({
        id: result.versionId,
        source: 'import',
        snapshotCommit: '0123abc',
        // The date of the content, from the package, not of the import
        contentDate: new Date('2026-12-22T13:16:00Z'),
        counts: { page: 2, oldAddress: 1, media: 2 }
      })

      const home = await findActiveItem(db, 'page', 'home')
      expect(home.data).toEqual(madeUpItems()[0].data)
      expect(Object.keys(home.media)).toEqual([
        'media/images/hero.png',
        'media/images/logo.svg'
      ])
      expect([...mediaStore.stored.keys()]).toEqual(
        Object.values(home.media).map((address) => address.slice(1))
      )
      expect(mediaStore.deleted).toEqual(['imports/upload-1/file'])
    })

    test('sends a content-import audit event with the counts', async () => {
      const mediaStore = fakeMediaStore(await readyImport('upload-1'))

      await run('upload-1', mediaStore)

      expect(audit).toHaveBeenCalledWith({
        event: 'content-import',
        service: 'backend',
        oid: admin,
        importId: 'upload-1',
        fileName: 'content-package.zip',
        outcome: 'complete',
        counts: { page: 2, oldAddress: 1, media: 2 }
      })
    })

    test('logs IDs, states and counts, but no copy', async () => {
      const mediaStore = fakeMediaStore(await readyImport('upload-1'))

      await run('upload-1', mediaStore)

      const logged = logger.info.mock.calls.flat().join('\n')
      expect(logged).toContain('Import upload-1: complete')
      expect(logged).not.toContain('A made-up home page')
      expect(logged).not.toContain('admin-oid')
    })

    test('readers see the previous version until the new one is complete', async () => {
      await seedActiveVersion()
      const mediaStore = fakeMediaStore(await readyImport('upload-1'))
      const seenDuringLoading = []
      mediaStore.putMediaFile.mockImplementation(async () => {
        seenDuringLoading.push((await findActiveContentVersion(db)).id)
        return { written: true }
      })

      await run('upload-1', mediaStore)

      expect(seenDuringLoading).toEqual(['earlier', 'earlier'])
    })

    test('reports a package that matches the active version as unchanged', async () => {
      const files = packageFiles()
      await run(
        'upload-1',
        fakeMediaStore(await readyImport('upload-1', files))
      )

      const result = await run(
        'upload-2',
        fakeMediaStore(await readyImport('upload-2', files))
      )

      expect(result).toMatchObject({ status: 'complete', unchanged: true })
      expect(result.versionId).toBeUndefined()
      expect(await db.collection('contentVersions').countDocuments()).toBe(1)
      expect(audit).toHaveBeenLastCalledWith(
        expect.objectContaining({ outcome: 'unchanged' })
      )
    })

    test('refuses a package that fails its checks, changing nothing', async () => {
      await seedActiveVersion()
      const files = packageFiles()
      delete files['media/images/hero.png']
      const mediaStore = fakeMediaStore(await readyImport('upload-1', files))

      const result = await run('upload-1', mediaStore)

      expect(result).toMatchObject({
        status: 'failed',
        errorCount: 1,
        errors: [expect.objectContaining({ code: 'MEDIA_MISSING' })]
      })
      expect((await findActiveContentVersion(db)).id).toBe('earlier')
      expect(await db.collection('contentVersions').countDocuments()).toBe(1)
      expect(mediaStore.stored.size).toBe(0)
      expect(mediaStore.deleted).toEqual(['imports/upload-1/file'])
    })

    test('refuses a file that is not a zip', async () => {
      await create('upload-1')
      await markImportReady(db, 'upload-1', {
        s3Key: 'imports/upload-1/file',
        fileName: 'notes.zip',
        logger
      })

      const result = await run(
        'upload-1',
        fakeMediaStore({ 'imports/upload-1/file': Buffer.from('not a zip') })
      )

      expect(result.errors).toEqual([
        expect.objectContaining({ code: 'PACKAGE_NOT_ZIP' })
      ])
    })

    test('a failure while loading fails the version and leaves the active one alone', async () => {
      await seedActiveVersion()
      const mediaStore = fakeMediaStore(await readyImport('upload-1'))
      mediaStore.putMediaFile.mockRejectedValueOnce(
        Object.assign(new Error('S3 is unavailable'), {
          name: 'ServiceUnavailable'
        })
      )

      await expect(run('upload-1', mediaStore)).rejects.toThrow(
        'S3 is unavailable'
      )

      const ended = await findImport(db, 'upload-1')
      expect(ended).toMatchObject({
        status: 'failed',
        errors: [expect.objectContaining({ code: 'IMPORT_STOPPED' })]
      })
      expect(
        await db.collection('contentVersions').findOne({ _id: ended.versionId })
      ).toMatchObject({ status: 'failed' })
      expect((await findActiveContentVersion(db)).id).toBe('earlier')
      expect(logger.error).toHaveBeenCalledWith(
        'Import upload-1: stopped by ServiceUnavailable'
      )
    })

    test('a failure reading the package fails the import', async () => {
      const mediaStore = fakeMediaStore(await readyImport('upload-1'))
      mediaStore.readPackage.mockRejectedValueOnce(new Error('NoSuchKey'))

      await expect(run('upload-1', mediaStore)).rejects.toThrow('NoSuchKey')
      expect((await findImport(db, 'upload-1')).status).toBe('failed')
      expect(await findActiveContentVersion(db)).toBeNull()
    })

    test('refuses an import that is not ready', async () => {
      await create('upload-1')

      await expect(run('upload-1', fakeMediaStore())).rejects.toThrow(
        'The import is not ready'
      )
      await expect(run('missing', fakeMediaStore())).rejects.toThrow(
        'The import is not ready'
      )
      expect((await findImport(db, 'upload-1')).status).toBe('waiting-for-scan')
    })

    test('refuses to run while another import holds the lock', async () => {
      const mediaStore = fakeMediaStore(await readyImport('upload-1'))
      const otherInstance = await locker.lock('content-import')

      await expect(run('upload-1', mediaStore)).rejects.toThrow(
        'Another import is running'
      )
      expect((await findImport(db, 'upload-1')).status).toBe('ready')
      await otherInstance.free()
    })
  })

  describe('after card writing is switched on', () => {
    const fixture = (path) =>
      readFile(new URL(`../fixtures/content/${path}`, import.meta.url))

    // The made-up fixture package, with its items changed as given
    async function fixturePackage(change) {
      const { items } = JSON.parse(await fixture('items.json'))
      const itemsJson = JSON.stringify({ items: change(items) })
      const media = [
        'media/images/placeholder-icon.svg',
        'media/images/placeholder-hero.svg',
        'media/downloads/sample-notes.md'
      ]
      return {
        'package.json': JSON.stringify({
          formatVersion: 1,
          snapshotCommit: '0000001',
          contentHash: createHash('sha256').update(itemsJson).digest('hex'),
          createdAt: '2026-12-23T00:00:00Z'
        }),
        'items.json': itemsJson,
        ...Object.fromEntries(
          await Promise.all(
            media.map(async (path) => [path, await fixture(path)])
          )
        )
      }
    }

    test('keeps the service’s cards, takes the rest from the package, and lists the package’s cards left out', async () => {
      await seedFixtures({ db, locker, logger, mediaStore: fakeMediaStore() })
      await switchAuthoringOn(db, { locker, logger, oid: admin })
      // A card changed in the service since the switch
      await db
        .collection('playcards')
        .updateOne(
          { number: 13 },
          { $set: { 'fields.title': 'Renamed in the service' } }
        )
      const files = await fixturePackage((items) => {
        const wild = items.find(({ key }) => key === 'made-up-wild-card')
        wild.data.title = 'Renamed in the package'
        const home = items.find(({ key }) => key === 'home')
        home.data.text.heroJumpLinkText = 'See the changed made-up areas'
        const extra = structuredClone(
          items.find(({ key }) => key === 'made-up-other-wild-card')
        )
        extra.key = 'made-up-new-in-package'
        extra.path = '/experiment/made-up-new-in-package'
        extra.data.id = 99
        return [...items, extra]
      })
      const mediaStore = fakeMediaStore(await readyImport('upload-1', files))

      const result = await run('upload-1', mediaStore)

      expect(result).toMatchObject({
        status: 'complete',
        leftOut: ['made-up-new-in-package']
      })
      expect(
        (await findActiveItem(db, 'experiment', 'made-up-wild-card')).data.title
      ).toBe('Renamed in the service')
      expect(
        await findActiveItem(db, 'experiment', 'made-up-new-in-package')
      ).toBeNull()
      expect(
        (await findActiveItem(db, 'page', 'home')).data.text.heroJumpLinkText
      ).toBe('See the changed made-up areas')
      expect(audit).toHaveBeenLastCalledWith(
        expect.objectContaining({ event: 'content-import', leftOut: 1 })
      )
      expect(await findImport(db, 'upload-1')).toMatchObject({
        leftOut: ['made-up-new-in-package']
      })
    })

    test('before the switch, takes the package’s cards as they are', async () => {
      await seedFixtures({ db, locker, logger, mediaStore: fakeMediaStore() })
      const files = await fixturePackage((items) => {
        items.find(({ key }) => key === 'made-up-wild-card').data.title =
          'Renamed in the package'
        return items
      })
      const mediaStore = fakeMediaStore(await readyImport('upload-1', files))

      const result = await run('upload-1', mediaStore)

      expect(result.leftOut).toBeUndefined()
      expect(
        (await findActiveItem(db, 'experiment', 'made-up-wild-card')).data.title
      ).toBe('Renamed in the package')
    })
  })

  describe('after a restart part way', () => {
    test('fails the interrupted import and its half-built version, and allows a new import', async () => {
      await seedActiveVersion()
      await db.collection('contentImports').insertOne({
        _id: 'upload-1',
        startedBy: admin,
        startedAt: new Date(),
        updatedAt: new Date(),
        status: 'loading',
        open: true,
        versionId: 'half-built'
      })
      await createContentVersion(db, { id: 'half-built', source: 'import' })

      await create('upload-2')

      expect(await findImport(db, 'upload-1')).toMatchObject({
        status: 'failed',
        errors: [expect.objectContaining({ code: 'IMPORT_INTERRUPTED' })]
      })
      expect(
        await db.collection('contentVersions').findOne({ _id: 'half-built' })
      ).toMatchObject({ status: 'failed' })
      expect((await findActiveContentVersion(db)).id).toBe('earlier')
      expect((await findImport(db, 'upload-2')).status).toBe('waiting-for-scan')
    })

    test('leaves a running import alone while it holds the lock', async () => {
      await db.collection('contentImports').insertOne({
        _id: 'upload-1',
        startedBy: admin,
        startedAt: new Date(),
        updatedAt: new Date(),
        status: 'loading',
        open: true
      })
      const running = await locker.lock('content-import')

      await expect(create('upload-2')).rejects.toThrow(ImportRefused)
      expect((await findImport(db, 'upload-1')).status).toBe('loading')
      await running.free()
    })
  })
})
