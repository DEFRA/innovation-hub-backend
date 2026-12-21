import Hapi from '@hapi/hapi'
import { MongoClient } from 'mongodb'
import { audit } from '@defra/cdp-auditing'

import { sessions } from './sessions.js'
import { recordSignIn } from '#/services/people.js'
import { roles, userToken } from '#/plugins/user-token.js'
import {
  audience,
  issuer,
  makeToken,
  startJwksServer,
  userTokenHeader
} from '#/common/test-helpers/user-tokens.js'

vi.mock('@defra/cdp-auditing', () => ({ audit: vi.fn() }))

describe('session revocation routes', () => {
  let client
  let db
  let jwksServer
  let server

  const reader = '00000000-0000-4000-8000-000000000001'
  const admin = '00000000-0000-4000-8000-000000000002'
  const adminToken = () =>
    userTokenHeader(
      makeToken({
        oid: admin,
        name: 'Test Admin',
        email: 'admin@example.com',
        roles: [roles.reader, roles.admin]
      })
    )

  beforeAll(async () => {
    client = await MongoClient.connect(globalThis.__MONGO_URI__)
    db = client.db('sessions-route-test')

    const jwks = await startJwksServer()
    jwksServer = jwks.server

    // The service token is checked by the server's default strategy, tested in
    // service-auth.test.js; here the routes run without it.
    server = Hapi.server()
    await server.register({
      plugin: userToken.plugin,
      options: { issuer, audience, jwksUri: jwks.jwksUri }
    })
    server.decorate('request', 'db', () => db, { apply: true })
    server.route(sessions)
    await server.initialize()
  })

  beforeEach(async () => {
    await db.dropDatabase()
    await recordSignIn(db, {
      oid: reader,
      name: 'Test Reader',
      email: 'reader@example.com',
      service: 'frontend'
    })
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
    await jwksServer.stop({ timeout: 0 })
    await client.close()
  })

  const revoke = (oid, headers = adminToken()) =>
    server.inject({
      method: 'POST',
      url: '/sessions/revocations',
      headers,
      payload: { oid }
    })

  const latest = (oid) => server.inject(`/sessions/revocations/${oid}`)

  const stored = () =>
    db.collection('sessionRevocations').findOne({ _id: reader })

  describe('POST /sessions/revocations', () => {
    test('an admin ends a person’s sessions', async () => {
      const before = Date.now()
      const response = await revoke(reader)

      expect(response.statusCode).toBe(204)
      expect(await stored()).toMatchObject({ revokedBy: admin })
      expect((await stored()).revokedAt.getTime()).toBeGreaterThanOrEqual(
        before
      )
    })

    test('sends a session-revoked audit event, with both object IDs only', async () => {
      await revoke(reader)

      expect(audit).toHaveBeenCalledTimes(1)
      expect(audit).toHaveBeenCalledWith({
        event: 'session-revoked',
        service: 'backend',
        oid: admin,
        personOid: reader
      })
    })

    test('answers 404 for someone who has never signed in, and records nothing', async () => {
      const response = await revoke('00000000-0000-4000-8000-000000000009')

      expect(response.statusCode).toBe(404)
      expect(await db.collection('sessionRevocations').countDocuments()).toBe(0)
      expect(audit).not.toHaveBeenCalled()
    })

    test.each([
      ['no user token', {}, 401],
      ['a reader', userTokenHeader(makeToken()), 403],
      ['a person with no role', userTokenHeader(makeToken({ roles: [] })), 403]
    ])('refuses %s and records nothing', async (_name, headers, statusCode) => {
      const response = await revoke(reader, headers)

      expect(response.statusCode).toBe(statusCode)
      expect(await stored()).toBeNull()
      expect(audit).not.toHaveBeenCalled()
    })

    test.each([
      ['no object ID', undefined],
      ['an object ID that is not a GUID', 'reader'],
      ['a query operator', { $ne: null }]
    ])('refuses %s with 400', async (_name, oid) => {
      const response = await revoke(oid)

      expect(response.statusCode).toBe(400)
      expect(await stored()).toBeNull()
    })
  })

  describe('GET /sessions/revocations/{oid}', () => {
    test('answers the latest revocation', async () => {
      await revoke(reader)
      const response = await latest(reader)

      expect(response.statusCode).toBe(200)
      expect(Object.keys(response.result)).toEqual(['revokedAt'])
      expect(response.result.revokedAt).toEqual((await stored()).revokedAt)
    })

    test('answers 404 when the person’s sessions were never ended', async () => {
      expect((await latest(reader)).statusCode).toBe(404)
    })

    test('needs no user token: the services call it on every request', async () => {
      await revoke(reader)

      expect((await latest(reader)).statusCode).toBe(200)
    })

    test('refuses an object ID that is not a GUID with 400', async () => {
      expect((await latest('reader')).statusCode).toBe(400)
    })
  })
})
