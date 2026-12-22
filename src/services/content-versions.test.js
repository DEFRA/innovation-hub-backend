import { audit } from '@defra/cdp-auditing'
import { MongoClient } from 'mongodb'
import { LockManager } from 'mongo-locks'

import {
  SwitchRefused,
  activateContentVersion,
  completeContentVersion,
  contentLock,
  createContentVersion,
  failContentVersion,
  findActiveContentVersion,
  listContentVersions,
  prepareContentVersions,
  removeOldContentVersions,
  switchContentVersion
} from './content-versions.js'

vi.mock('@defra/cdp-auditing', () => ({ audit: vi.fn() }))

describe('content versions', () => {
  let client
  let db

  beforeAll(async () => {
    client = await MongoClient.connect(globalThis.__MONGO_URI__)
    db = client.db('content-versions-test')
  })

  beforeEach(async () => {
    await db.dropDatabase()
    await prepareContentVersions(db)
  })

  afterAll(async () => {
    await client.close()
  })

  const createdAt = new Date('2026-01-01T00:00:00Z')
  const switchedAt = new Date('2026-01-02T00:00:00Z')
  const versions = () => db.collection('contentVersions')
  const activeState = () =>
    db.collection('contentState').findOne({ _id: 'active' })

  async function makeComplete(id, options = {}) {
    await createContentVersion(db, {
      id,
      source: 'fixture',
      now: createdAt,
      ...options
    })
    await completeContentVersion(db, id)
  }

  describe('building', () => {
    test('starts a new version as building', async () => {
      await createContentVersion(db, {
        id: 'v1',
        source: 'fixture',
        now: createdAt
      })

      expect(await versions().findOne({ _id: 'v1' })).toEqual({
        _id: 'v1',
        source: 'fixture',
        createdAt,
        status: 'building'
      })
    })

    test('records where an imported version came from', async () => {
      await createContentVersion(db, {
        id: 'v1',
        source: 'import',
        now: createdAt,
        importId: 'upload-1',
        importedBy: 'admin-oid',
        contentHash: 'abc123',
        snapshotCommit: '0182c27',
        deltaCommit: 'def4567'
      })

      expect(await versions().findOne({ _id: 'v1' })).toEqual({
        _id: 'v1',
        source: 'import',
        createdAt,
        status: 'building',
        importId: 'upload-1',
        importedBy: 'admin-oid',
        contentHash: 'abc123',
        snapshotCommit: '0182c27',
        deltaCommit: 'def4567'
      })
    })

    test('refuses an unknown source', async () => {
      await expect(
        createContentVersion(db, { id: 'v1', source: 'somewhere' })
      ).rejects.toThrow(/Unknown content version source/)
    })

    test('completes a version with its counts', async () => {
      await createContentVersion(db, { id: 'v1', source: 'import' })
      await completeContentVersion(db, 'v1', {
        counts: { page: 3, media: 2 }
      })

      expect(await versions().findOne({ _id: 'v1' })).toMatchObject({
        status: 'complete',
        counts: { page: 3, media: 2 }
      })
    })

    test('refuses to complete a version twice', async () => {
      await makeComplete('v1')

      await expect(completeContentVersion(db, 'v1')).rejects.toThrow(
        /not being built/
      )
    })

    test('marks a version that did not finish as failed', async () => {
      await createContentVersion(db, { id: 'v1', source: 'import' })
      await failContentVersion(db, 'v1')

      expect(await versions().findOne({ _id: 'v1' })).toMatchObject({
        status: 'failed'
      })
      await expect(completeContentVersion(db, 'v1')).rejects.toThrow(
        /not being built/
      )
    })

    test('refuses to fail a version that is not being built', async () => {
      await makeComplete('v1')

      await expect(failContentVersion(db, 'v1')).rejects.toThrow(
        /not being built/
      )
    })
  })

  describe('activating', () => {
    test('finds no active version when none is active', async () => {
      await makeComplete('v1')

      expect(await findActiveContentVersion(db)).toBeNull()
    })

    test('gives the content date it was created with, not when it was imported', async () => {
      const contentDate = new Date('2025-12-22T13:16:53Z')
      await makeComplete('v1', { contentDate })
      await activateContentVersion(db, 'v1', {
        switchedBy: 'seed',
        now: switchedAt
      })

      expect(await findActiveContentVersion(db)).toMatchObject({
        createdAt,
        contentDate
      })
    })

    test('finds the active version once it is completed and activated', async () => {
      await makeComplete('v1', { snapshotCommit: '0182c27' })

      expect(
        await activateContentVersion(db, 'v1', {
          switchedBy: 'seed',
          now: switchedAt
        })
      ).toBeUndefined()

      expect(await findActiveContentVersion(db)).toEqual({
        id: 'v1',
        source: 'fixture',
        createdAt,
        contentDate: createdAt,
        status: 'complete',
        active: true,
        snapshotCommit: '0182c27'
      })
      expect(await activeState()).toEqual({
        _id: 'active',
        versionId: 'v1',
        switchedAt,
        switchedBy: 'seed'
      })
    })

    test.each([
      ['still being built', 'building'],
      ['failed', 'failed']
    ])('refuses to activate a version %s', async (_, status) => {
      await createContentVersion(db, { id: 'v1', source: 'import' })
      if (status === 'failed') await failContentVersion(db, 'v1')

      await expect(
        activateContentVersion(db, 'v1', { switchedBy: 'admin-oid' })
      ).rejects.toThrow(/Only a complete content version can be active/)
      expect(await findActiveContentVersion(db)).toBeNull()
    })

    test('refuses to activate a version that does not exist', async () => {
      await expect(
        activateContentVersion(db, 'missing', { switchedBy: 'admin-oid' })
      ).rejects.toThrow(/Only a complete content version can be active/)
    })

    test('refuses to activate without saying who is switching', async () => {
      await makeComplete('v1')

      await expect(activateContentVersion(db, 'v1', {})).rejects.toThrow(
        /Say who or what/
      )
    })

    test('switching keeps the earlier version and says which it replaced', async () => {
      await makeComplete('v1')
      await makeComplete('v2')
      await activateContentVersion(db, 'v1', { switchedBy: 'seed' })

      expect(
        await activateContentVersion(db, 'v2', { switchedBy: 'admin-oid' })
      ).toBe('v1')

      expect((await findActiveContentVersion(db)).id).toBe('v2')
      expect(await versions().findOne({ _id: 'v1' })).toMatchObject({
        status: 'complete'
      })
      expect(await activeState()).toMatchObject({ switchedBy: 'admin-oid' })
    })

    test('readers never see a moment with no active version', async () => {
      await makeComplete('v1')
      await makeComplete('v2')
      await activateContentVersion(db, 'v1', { switchedBy: 'seed' })

      // Switch back and forth while reading, all at once.
      const switches = []
      const reads = []
      for (let i = 0; i < 20; i++) {
        switches.push(
          activateContentVersion(db, i % 2 ? 'v1' : 'v2', {
            switchedBy: 'admin-oid'
          })
        )
        reads.push(findActiveContentVersion(db))
      }
      await Promise.all(switches)
      const seen = (await Promise.all(reads)).map((version) => version?.id)

      expect(seen).toHaveLength(20)
      expect(seen.every((id) => id === 'v1' || id === 'v2')).toBe(true)
    })
  })

  describe('#switchContentVersion', () => {
    const logger = { info: vi.fn() }
    let locker
    const switchTo = (id) =>
      switchContentVersion(db, id, {
        locker,
        logger,
        oid: 'admin-oid',
        now: switchedAt
      })

    beforeEach(async () => {
      vi.clearAllMocks()
      locker = new LockManager(db.collection('mongo-locks'))
      await makeComplete('v1')
      await makeComplete('v2')
      await activateContentVersion(db, 'v2', { switchedBy: 'import' })
    })

    test('makes a kept version active, recording the admin, and sends the audit event', async () => {
      await switchTo('v1')

      expect(await activeState()).toEqual({
        _id: 'active',
        versionId: 'v1',
        switchedAt,
        switchedBy: 'admin-oid'
      })
      expect(audit).toHaveBeenCalledExactlyOnceWith({
        event: 'content-version-activated',
        service: 'backend',
        oid: 'admin-oid',
        versionId: 'v1',
        replacedVersionId: 'v2'
      })
      expect(logger.info).toHaveBeenCalledWith(
        'Content version v1 made active, replacing v2'
      )
      expect(await locker.lock(contentLock)).toBeTruthy()
    })

    test('changes nothing and sends no event for the version already active', async () => {
      const before = await activeState()

      await switchTo('v2')

      expect(await activeState()).toEqual(before)
      expect(audit).not.toHaveBeenCalled()
    })

    test.each([
      ['an unknown version', 'v9', 'not-found', async () => {}],
      [
        'a version being built',
        'v3',
        'not-complete',
        () => createContentVersion(db, { id: 'v3', source: 'import' })
      ],
      [
        'a failed version',
        'v3',
        'not-complete',
        async () => {
          await createContentVersion(db, { id: 'v3', source: 'import' })
          await failContentVersion(db, 'v3')
        }
      ]
    ])('refuses %s', async (_case, id, reason, arrange) => {
      await arrange()
      const before = await activeState()

      const refused = await switchTo(id).catch((error) => error)

      expect(refused).toBeInstanceOf(SwitchRefused)
      expect(refused.reason).toBe(reason)
      expect(await activeState()).toEqual(before)
      expect(audit).not.toHaveBeenCalled()
      expect(await locker.lock(contentLock)).toBeTruthy()
    })

    test('refuses while an import holds the lock', async () => {
      const importLock = await locker.lock(contentLock)

      const refused = await switchTo('v1').catch((error) => error)

      expect(refused).toBeInstanceOf(SwitchRefused)
      expect(refused.reason).toBe('busy')
      expect((await activeState()).versionId).toBe('v2')
      await importLock.free()
    })
  })

  describe('#removeOldContentVersions', () => {
    const logger = { info: vi.fn() }
    let deleted
    const mediaStore = {
      deleteKeys: vi.fn(async (keys) => deleted.push(...keys))
    }
    const remove = (keep = 3) =>
      removeOldContentVersions(db, { mediaStore, logger, keep })

    // A complete version a day apart from the others, with one item and the media keys given
    async function makeVersion(id, day, keys, status = 'complete') {
      await createContentVersion(db, {
        id,
        source: 'import',
        now: new Date(`2026-01-${String(day).padStart(2, '0')}T00:00:00Z`)
      })
      await db
        .collection('contentItems')
        .insertOne({ versionId: id, kind: 'page', key: 'home', data: {} })
      if (keys.length > 0) {
        await db.collection('mediaFiles').insertMany(
          keys.map((key, index) => ({
            versionId: id,
            path: `media/${index}.png`,
            key
          }))
        )
      }
      if (status === 'complete') await completeContentVersion(db, id)
      if (status === 'failed') await failContentVersion(db, id)
    }

    const ids = async () =>
      (await versions().find().sort({ _id: 1 }).toArray()).map(({ _id }) => _id)
    const recordsOf = async (collection) =>
      (await db.collection(collection).distinct('versionId')).sort()

    beforeEach(() => {
      deleted = []
      vi.clearAllMocks()
    })

    test('keeps the newest three and the active one, and removes the rest with what only they use', async () => {
      await makeVersion('v1', 1, ['media/shared.png', 'media/v1.png'])
      await makeVersion('v2', 2, ['media/shared.png', 'media/v2.png'])
      await makeVersion('v3', 3, ['media/shared.png'])
      await makeVersion('v4', 4, ['media/shared.png', 'media/v2.png'])
      await makeVersion('v5', 5, ['media/shared.png'])
      await makeVersion('failed', 6, ['media/failed.png'], 'failed')
      await makeVersion('building', 7, ['media/building.png'], 'building')
      await activateContentVersion(db, 'v1', { switchedBy: 'admin-oid' })

      const result = await remove()

      expect(result).toEqual({ removed: ['failed', 'v2'], mediaDeleted: 1 })
      expect(await ids()).toEqual(['building', 'v1', 'v3', 'v4', 'v5'])
      expect(await recordsOf('contentItems')).toEqual(await ids())
      expect(await recordsOf('mediaFiles')).toEqual(await ids())
      // v2.png is still v4's; shared.png is everyone's
      expect(deleted).toEqual(['media/failed.png'])
      expect((await activeState()).versionId).toBe('v1')
      expect(logger.info).toHaveBeenCalledWith(
        'Removed 2 content versions and 1 media files'
      )
    })

    test('removes nothing while there are no more than are kept', async () => {
      await makeVersion('v1', 1, ['media/v1.png'])
      await makeVersion('v2', 2, ['media/v2.png'])
      await activateContentVersion(db, 'v2', { switchedBy: 'import' })

      expect(await remove()).toEqual({ removed: [], mediaDeleted: 0 })
      expect(await ids()).toEqual(['v1', 'v2'])
      expect(mediaStore.deleteKeys).not.toHaveBeenCalled()
    })

    test('keeps another number when set', async () => {
      await makeVersion('v1', 1, [])
      await makeVersion('v2', 2, [])
      await activateContentVersion(db, 'v2', { switchedBy: 'import' })

      expect((await remove(1)).removed).toEqual(['v1'])
    })

    test('finishes a removal that stopped part way, and never lists or switches to it', async () => {
      await makeVersion('v1', 1, ['media/v1.png'])
      await makeVersion('v2', 2, [])
      await makeVersion('v3', 3, [])
      await makeVersion('v4', 4, [])
      await activateContentVersion(db, 'v4', { switchedBy: 'import' })
      mediaStore.deleteKeys.mockRejectedValueOnce(new Error('S3 is down'))

      await expect(remove()).rejects.toThrow('S3 is down')
      expect((await listContentVersions(db)).map(({ id }) => id)).toEqual([
        'v4',
        'v3',
        'v2'
      ])

      expect((await remove()).removed).toEqual(['v1'])
      expect(deleted).toEqual(['media/v1.png'])
      expect(await ids()).toEqual(['v2', 'v3', 'v4'])
    })
  })

  describe('preparing the store', () => {
    async function spec001Store() {
      await versions().createIndex(
        { active: 1 },
        { unique: true, partialFilterExpression: { active: true } }
      )
      await versions().insertMany([
        {
          _id: 'fixture-1',
          source: 'fixture',
          createdAt,
          status: 'complete',
          active: true
        },
        {
          _id: 'older',
          source: 'fixture',
          createdAt,
          status: 'complete',
          active: false
        }
      ])
    }

    beforeEach(async () => {
      await db.dropDatabase()
    })

    test('moves spec 001 active flag into the content state', async () => {
      await spec001Store()

      await prepareContentVersions(db, { now: switchedAt })

      expect(await activeState()).toEqual({
        _id: 'active',
        versionId: 'fixture-1',
        switchedAt,
        switchedBy: 'seed'
      })
      expect(
        await versions().countDocuments({ active: { $exists: true } })
      ).toBe(0)
      expect(await versions().indexExists('active_1')).toBe(false)
      expect((await findActiveContentVersion(db)).id).toBe('fixture-1')
    })

    test('is safe to run again, and by two instances at once', async () => {
      await spec001Store()

      await Promise.all([
        prepareContentVersions(db, { now: switchedAt }),
        prepareContentVersions(db, { now: switchedAt })
      ])
      await prepareContentVersions(db)

      expect(await activeState()).toMatchObject({ versionId: 'fixture-1' })
      expect(await db.collection('contentState').countDocuments()).toBe(1)
    })

    test('never replaces an active version already in the content state', async () => {
      await spec001Store()
      await db.collection('contentState').insertOne({
        _id: 'active',
        versionId: 'older',
        switchedAt,
        switchedBy: 'admin-oid'
      })

      await prepareContentVersions(db)

      expect(await activeState()).toMatchObject({ versionId: 'older' })
    })

    test('works on an empty store', async () => {
      await prepareContentVersions(db)

      expect(await activeState()).toBeNull()
    })
  })

  describe('#listContentVersions', () => {
    async function complete(id, { at, ...details }) {
      await createContentVersion(db, {
        id,
        source: 'import',
        now: new Date(at),
        ...details
      })
      await completeContentVersion(db, id, { counts: { page: 1 } })
    }

    test('lists complete versions newest first, the active one marked, with who imported each', async () => {
      await db
        .collection('people')
        .insertOne({ _id: 'admin-oid', name: 'Made-up Admin' })
      await createContentVersion(db, {
        id: 'fixture',
        source: 'fixture',
        now: new Date('2026-01-01')
      })
      await completeContentVersion(db, 'fixture')
      await complete('first', {
        at: '2026-02-01',
        importId: 'upload-1',
        importedBy: 'admin-oid',
        snapshotCommit: 'abc1234'
      })
      await complete('second', {
        at: '2026-03-01',
        importId: 'upload-2',
        importedBy: 'gone-oid'
      })
      await createContentVersion(db, {
        id: 'building',
        source: 'import',
        now: new Date('2026-04-01')
      })
      await createContentVersion(db, {
        id: 'failed',
        source: 'import',
        now: new Date('2026-04-02')
      })
      await failContentVersion(db, 'failed')
      await activateContentVersion(db, 'first', { switchedBy: 'import' })

      expect(await listContentVersions(db)).toEqual([
        {
          id: 'second',
          source: 'import',
          createdAt: new Date('2026-03-01'),
          contentDate: new Date('2026-03-01'),
          status: 'complete',
          active: false,
          counts: { page: 1 },
          importId: 'upload-2',
          importedBy: { oid: 'gone-oid', name: null }
        },
        {
          id: 'first',
          source: 'import',
          createdAt: new Date('2026-02-01'),
          contentDate: new Date('2026-02-01'),
          status: 'complete',
          active: true,
          snapshotCommit: 'abc1234',
          counts: { page: 1 },
          importId: 'upload-1',
          importedBy: { oid: 'admin-oid', name: 'Made-up Admin' }
        },
        {
          id: 'fixture',
          source: 'fixture',
          createdAt: new Date('2026-01-01'),
          contentDate: new Date('2026-01-01'),
          status: 'complete',
          active: false
        }
      ])
    })

    test('an empty list before any version is complete', async () => {
      expect(await listContentVersions(db)).toEqual([])
    })
  })
})
