import { MongoClient } from 'mongodb'

import {
  createPeopleIndexes,
  findPeopleByEmail,
  recordSignIn
} from './people.js'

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

  describe('#findPeopleByEmail', () => {
    const signIn = (fields) =>
      recordSignIn(db, { service: 'frontend', now: first, ...fields })

    test('finds a person by email, whatever its case', async () => {
      await signIn({ oid, name: 'Test Reader', email: 'reader@example.com' })

      expect(await findPeopleByEmail(db, 'Reader@EXAMPLE.com')).toEqual([
        {
          oid,
          name: 'Test Reader',
          email: 'reader@example.com',
          lastSignInAt: first
        }
      ])
    })

    test('gives the organisation they write for, once it is set', async () => {
      await signIn({ oid, name: 'Test Author', email: 'author@example.com' })
      await people().updateOne(
        { _id: oid },
        { $set: { organisationId: 'made-up-organisation' } }
      )

      const [found] = await findPeopleByEmail(db, 'author@example.com')

      expect(found.organisationId).toBe('made-up-organisation')
    })

    test('finds no one for an email nobody signed in with', async () => {
      await signIn({ oid, name: 'Test Reader', email: 'reader@example.com' })

      expect(await findPeopleByEmail(db, 'someone@example.com')).toEqual([])
    })

    test('does not match part of an email', async () => {
      await signIn({ oid, name: 'Test Reader', email: 'reader@example.com' })

      expect(await findPeopleByEmail(db, 'reader@example')).toEqual([])
    })

    test('lists the most recent sign-in first if two accounts share an email', async () => {
      const otherOid = '00000000-0000-4000-8000-000000000009'
      await signIn({ oid, name: 'Old Account', email: 'reader@example.com' })
      await signIn({
        oid: otherOid,
        name: 'New Account',
        email: 'reader@example.com',
        now: later
      })

      const found = await findPeopleByEmail(db, 'reader@example.com')

      expect(found.map((person) => person.oid)).toEqual([otherOid, oid])
    })
  })
})
