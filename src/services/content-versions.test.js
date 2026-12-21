import { MongoClient } from 'mongodb'

import {
  activateContentVersion,
  completeContentVersion,
  createContentVersion,
  createContentVersionIndexes,
  findActiveContentVersion
} from './content-versions.js'

describe('content versions', () => {
  let client
  let db

  beforeAll(async () => {
    client = await MongoClient.connect(globalThis.__MONGO_URI__)
    db = client.db('content-versions-test')
  })

  beforeEach(async () => {
    await db.dropDatabase()
    await createContentVersionIndexes(db)
  })

  afterAll(async () => {
    await client.close()
  })

  const createdAt = new Date('2026-01-01T00:00:00Z')

  async function makeComplete(id) {
    await createContentVersion(db, { id, source: 'fixture', now: createdAt })
    await completeContentVersion(db, id)
  }

  test('starts a new version as building and inactive', async () => {
    await createContentVersion(db, {
      id: 'v1',
      source: 'fixture',
      now: createdAt
    })

    expect(
      await db.collection('contentVersions').findOne({ _id: 'v1' })
    ).toEqual({
      _id: 'v1',
      source: 'fixture',
      createdAt,
      status: 'building',
      active: false
    })
  })

  test('refuses an unknown source', async () => {
    await expect(
      createContentVersion(db, { id: 'v1', source: 'somewhere' })
    ).rejects.toThrow(/Unknown content version source/)
  })

  test('finds no active version when none is active', async () => {
    await makeComplete('v1')

    expect(await findActiveContentVersion(db)).toBeNull()
  })

  test('refuses to activate a version still being built', async () => {
    await createContentVersion(db, { id: 'v1', source: 'fixture' })

    await expect(activateContentVersion(db, 'v1')).rejects.toThrow(
      /Only a complete content version can be active/
    )
    expect(await findActiveContentVersion(db)).toBeNull()
  })

  test('refuses to activate a version that does not exist', async () => {
    await expect(activateContentVersion(db, 'missing')).rejects.toThrow(
      /Only a complete content version can be active/
    )
  })

  test('refuses to complete a version twice', async () => {
    await makeComplete('v1')

    await expect(completeContentVersion(db, 'v1')).rejects.toThrow(
      /not being built/
    )
  })

  test('finds the active version once it is completed and activated', async () => {
    await makeComplete('v1')
    await activateContentVersion(db, 'v1')

    expect(await findActiveContentVersion(db)).toEqual({
      id: 'v1',
      source: 'fixture',
      createdAt
    })
  })

  test('activating another version deactivates the first and keeps it', async () => {
    await makeComplete('v1')
    await makeComplete('v2')
    await activateContentVersion(db, 'v1')
    await activateContentVersion(db, 'v2')

    expect((await findActiveContentVersion(db)).id).toBe('v2')
    expect(
      await db.collection('contentVersions').countDocuments({ active: true })
    ).toBe(1)
    expect(
      await db.collection('contentVersions').findOne({ _id: 'v1' })
    ).toMatchObject({
      status: 'complete',
      active: false
    })
  })

  test('the database refuses a second active version', async () => {
    const versions = db.collection('contentVersions')
    await versions.insertOne({ _id: 'v1', status: 'complete', active: true })

    await expect(
      versions.insertOne({ _id: 'v2', status: 'complete', active: true })
    ).rejects.toThrow(/duplicate key/)
  })
})
