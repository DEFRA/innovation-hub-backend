import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MongoClient } from 'mongodb'
import { LockManager } from 'mongo-locks'

import {
  earlierFixtureVersionId,
  fixturePackageFolder,
  seedFixtures
} from './seed-fixtures.js'
import { findActiveItem, prepareContentItems } from './content-items.js'
import {
  activateContentVersion,
  completeContentVersion,
  createContentVersion,
  prepareContentVersions,
  findActiveContentVersion
} from '#/services/content-versions.js'

function fakeMediaStore() {
  const stored = new Map()
  return {
    stored,
    putMediaFile: vi.fn(async ({ key, contents }) => {
      stored.set(key, contents)
      return { written: true }
    })
  }
}

describe('#seedFixtures', () => {
  let client
  let db
  let locker
  let mediaStore
  const logger = { info: vi.fn(), error: vi.fn() }

  beforeAll(async () => {
    client = await MongoClient.connect(globalThis.__MONGO_URI__)
    db = client.db('seed-fixtures-test')
  })

  beforeEach(async () => {
    await db.dropDatabase()
    await prepareContentVersions(db)
    await prepareContentItems(db)
    locker = new LockManager(db.collection('mongo-locks'))
    mediaStore = fakeMediaStore()
  })

  afterAll(async () => {
    await client.close()
  })

  const versions = () => db.collection('contentVersions')
  const seed = (options) =>
    seedFixtures({ db, locker, logger, mediaStore, ...options })

  test('loads the made-up package as the active version', async () => {
    await seed()

    const active = await findActiveContentVersion(db)
    expect(active).toMatchObject({
      source: 'fixture',
      status: 'complete',
      counts: { page: 30, oldAddress: 1, media: 3 }
    })
    expect(await db.collection('contentState').findOne()).toMatchObject({
      versionId: active.id,
      switchedBy: 'seed'
    })

    const layout = await findActiveItem(db, 'page', 'layout')
    expect(Object.keys(layout.media).toSorted()).toEqual([
      'media/images/placeholder-hero.svg',
      'media/images/placeholder-icon.svg'
    ])
    expect(mediaStore.stored.size).toBe(3)
  })

  test('adds nothing the second time', async () => {
    await seed()
    await seed()

    expect(await versions().countDocuments()).toBe(1)
  })

  test('does not replace a version that is already active', async () => {
    await createContentVersion(db, { id: 'imported', source: 'import' })
    await completeContentVersion(db, 'imported')
    await activateContentVersion(db, 'imported', { switchedBy: 'import' })

    await seed()

    expect((await findActiveContentVersion(db)).id).toBe('imported')
    expect(await versions().countDocuments()).toBe(1)
  })

  test("removes the earlier release's empty fixture version, and seeds in its place", async () => {
    await createContentVersion(db, {
      id: earlierFixtureVersionId,
      source: 'fixture'
    })
    await completeContentVersion(db, earlierFixtureVersionId)
    await activateContentVersion(db, earlierFixtureVersionId, {
      switchedBy: 'seed'
    })

    await seed()

    expect(
      await versions().findOne({ _id: earlierFixtureVersionId })
    ).toBeNull()
    expect(await findActiveContentVersion(db)).toMatchObject({
      source: 'fixture',
      counts: { page: 30, oldAddress: 1, media: 3 }
    })
  })

  test('removes the earlier fixture version without replacing an active import', async () => {
    await createContentVersion(db, {
      id: earlierFixtureVersionId,
      source: 'fixture'
    })
    await createContentVersion(db, { id: 'imported', source: 'import' })
    await completeContentVersion(db, 'imported')
    await activateContentVersion(db, 'imported', { switchedBy: 'import' })

    await seed()

    expect((await findActiveContentVersion(db)).id).toBe('imported')
    expect(await versions().countDocuments()).toBe(1)
  })

  describe('when it cannot seed', () => {
    let folder

    beforeEach(async () => {
      folder = await mkdtemp(join(tmpdir(), 'fixture-test-'))
      await cp(fixturePackageFolder, folder, { recursive: true })
    })

    afterEach(async () => {
      await rm(folder, { recursive: true, force: true })
    })

    test('refuses a package that fails its checks, logs it, and changes nothing', async () => {
      await writeFile(join(folder, 'items.json'), '{"items":[]}')

      await seed({ folder })

      expect(await versions().countDocuments()).toBe(0)
      expect(logger.error).toHaveBeenCalledWith(
        'The fixture content was not seeded: The fixture package has 1 problems, the first: CONTENT_HASH_MISMATCH at items.json'
      )
    })

    test('fails the version if loading fails, and still lets the service start', async () => {
      mediaStore.putMediaFile.mockRejectedValueOnce(new Error('S3 is down'))

      await expect(seed()).resolves.toBeUndefined()

      expect(await findActiveContentVersion(db)).toBeNull()
      expect(await versions().findOne()).toMatchObject({ status: 'failed' })
      expect(logger.error).toHaveBeenCalledWith(
        'The fixture content was not seeded: S3 is down'
      )
    })
  })

  test('leaves the work to another instance holding the lock', async () => {
    const otherInstance = await locker.lock('seed-fixtures')

    await seed()

    expect(await versions().countDocuments()).toBe(0)
    expect(logger.info).toHaveBeenCalledWith(
      'Another instance is seeding fixtures'
    )
    await otherInstance.free()
  })

  test('frees the lock when it has finished', async () => {
    await seed()

    const lock = await locker.lock('seed-fixtures')
    expect(lock).toBeTruthy()
    await lock.free()
  })
})
