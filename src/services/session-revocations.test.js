import { MongoClient } from 'mongodb'

import { recordSignIn } from './people.js'
import { getRevocation, revokeSessions } from './session-revocations.js'

describe('#sessionRevocations', () => {
  let client
  let db
  const revocations = () => db.collection('sessionRevocations')
  const person = '00000000-0000-4000-8000-000000000001'
  const admin = '00000000-0000-4000-8000-000000000002'
  const first = new Date('2026-01-01T09:00:00Z')
  const later = new Date('2026-01-02T09:00:00Z')

  beforeAll(async () => {
    client = await MongoClient.connect(globalThis.__MONGO_URI__)
    db = client.db('session-revocations-test')
  })

  beforeEach(async () => {
    await db.dropDatabase()
    await recordSignIn(db, {
      oid: person,
      name: 'Test Reader',
      email: 'reader@example.com',
      service: 'frontend',
      now: first
    })
  })

  afterAll(async () => {
    await client.close()
  })

  test('records who ended the person’s sessions, and when', async () => {
    expect(
      await revokeSessions(db, { oid: person, revokedBy: admin, now: first })
    ).toBe(true)

    expect(await revocations().findOne({ _id: person })).toEqual({
      _id: person,
      revokedAt: first,
      revokedBy: admin
    })
  })

  test('keeps one record per person, with the latest revocation', async () => {
    await revokeSessions(db, { oid: person, revokedBy: admin, now: first })
    await revokeSessions(db, { oid: person, revokedBy: admin, now: later })

    expect(await revocations().countDocuments()).toBe(1)
    expect(await getRevocation(db, person)).toEqual({ revokedAt: later })
  })

  test('records nothing for someone who has never signed in', async () => {
    const stranger = '00000000-0000-4000-8000-000000000009'

    expect(
      await revokeSessions(db, { oid: stranger, revokedBy: admin, now: first })
    ).toBe(false)
    expect(await revocations().countDocuments()).toBe(0)
  })

  test('finds no revocation for someone whose sessions were never ended', async () => {
    expect(await getRevocation(db, person)).toBeNull()
  })
})
