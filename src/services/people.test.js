import { MongoClient } from 'mongodb'

import { createPeopleIndexes, recordSignIn } from './people.js'

describe('#people', () => {
  let client
  let db
  const people = () => db.collection('people')
  const oid = '00000000-0000-4000-8000-000000000001'
  const first = new Date('2026-01-01T09:00:00Z')
  const later = new Date('2026-01-02T09:00:00Z')

  beforeAll(async () => {
    client = await MongoClient.connect(globalThis.__MONGO_URI__)
    db = client.db('people-test')
  })

  beforeEach(async () => {
    await db.dropDatabase()
    await createPeopleIndexes(db)
  })

  afterAll(async () => {
    await client.close()
  })

  test('records a first sign-in', async () => {
    await recordSignIn(db, {
      oid,
      name: 'Test Reader',
      email: 'Reader@Example.com',
      service: 'frontend',
      now: first
    })

    expect(await people().findOne({ _id: oid })).toEqual({
      _id: oid,
      name: 'Test Reader',
      email: 'reader@example.com',
      firstSignInAt: first,
      lastSignInAt: first,
      lastService: 'frontend'
    })
  })

  test('keeps the first sign-in time and updates the rest', async () => {
    await recordSignIn(db, {
      oid,
      name: 'Test Reader',
      email: 'reader@example.com',
      service: 'frontend',
      now: first
    })
    await recordSignIn(db, {
      oid,
      name: 'Test Reader Renamed',
      email: 'renamed@example.com',
      service: 'admin',
      now: later
    })

    expect(await people().countDocuments()).toBe(1)
    expect(await people().findOne({ _id: oid })).toEqual({
      _id: oid,
      name: 'Test Reader Renamed',
      email: 'renamed@example.com',
      firstSignInAt: first,
      lastSignInAt: later,
      lastService: 'admin'
    })
  })

  test('stores no email when the token has none', async () => {
    await recordSignIn(db, { oid, name: 'Test Reader', service: 'frontend' })

    expect((await people().findOne({ _id: oid })).email).toBeNull()
  })

  test('refuses an unknown service', async () => {
    await expect(
      recordSignIn(db, { oid, name: 'Test Reader', service: 'elsewhere' })
    ).rejects.toThrow('Unknown sign-in service: elsewhere')
    expect(await people().countDocuments()).toBe(0)
  })

  test('indexes people by email', async () => {
    const indexes = await people().indexes()

    expect(indexes.map((index) => index.key)).toContainEqual({ email: 1 })
  })
})
