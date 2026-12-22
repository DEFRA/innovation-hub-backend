import { MongoClient } from 'mongodb'
import { LockManager } from 'mongo-locks'

import { fixtureContentVersionId, seedFixtures } from './seed-fixtures.js'
import {
  activateContentVersion,
  completeContentVersion,
  createContentVersion,
  prepareContentVersions,
  findActiveContentVersion
} from '#/services/content-versions.js'

describe('#seedFixtures', () => {
  let client
  let db
  let locker
  const logger = { info: vi.fn() }

  beforeAll(async () => {
    client = await MongoClient.connect(globalThis.__MONGO_URI__)
    db = client.db('seed-fixtures-test')
  })

  beforeEach(async () => {
    await db.dropDatabase()
    await prepareContentVersions(db)
    locker = new LockManager(db.collection('mongo-locks'))
  })

  afterAll(async () => {
    await client.close()
  })

  const versions = () => db.collection('contentVersions')
  const seed = () => seedFixtures({ db, locker, logger })

  test('seeds an active fixture version into an empty store', async () => {
    await seed()

    expect(await findActiveContentVersion(db)).toMatchObject({
      id: fixtureContentVersionId,
      source: 'fixture'
    })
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
    expect(
      await versions().findOne({ _id: fixtureContentVersionId })
    ).toMatchObject({ status: 'complete' })
  })

  test('finishes a fixture version left half-built by an earlier start', async () => {
    await createContentVersion(db, {
      id: fixtureContentVersionId,
      source: 'fixture'
    })

    await seed()

    expect((await findActiveContentVersion(db)).id).toBe(
      fixtureContentVersionId
    )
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
