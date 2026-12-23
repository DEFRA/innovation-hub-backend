import Hapi from '@hapi/hapi'
import { audit } from '@defra/cdp-auditing'
import { MongoClient } from 'mongodb'

import { people } from './people.js'
import { createPeopleIndexes, recordSignIn } from '#/services/people.js'
import { roles, userToken } from '#/plugins/user-token.js'
import {
  audience,
  issuer,
  makeToken,
  startJwksServer,
  userTokenHeader
} from '#/common/test-helpers/user-tokens.js'

vi.mock('@defra/cdp-auditing', () => ({ audit: vi.fn() }))

describe('people routes', () => {
  let client
  let db
  let jwksServer
  let server

  beforeAll(async () => {
    client = await MongoClient.connect(globalThis.__MONGO_URI__)
    db = client.db('people-route-test')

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
    server.route(people)
    await server.initialize()
  })

  beforeEach(async () => {
    audit.mockClear()
    await db.dropDatabase()
    await createPeopleIndexes(db)
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
    await jwksServer.stop({ timeout: 0 })
    await client.close()
  })

  describe('POST /people/sign-ins', () => {
    const signIn = (headers, payload = { service: 'frontend' }) =>
      server.inject({
        method: 'POST',
        url: '/people/sign-ins',
        headers,
        payload
      })

    const person = () =>
      db
        .collection('people')
        .findOne({ _id: '00000000-0000-4000-8000-000000000001' })

    test('records a reader from their token', async () => {
      const response = await signIn(userTokenHeader(makeToken()))

      expect(response.statusCode).toBe(204)
      expect(await person()).toMatchObject({
        name: 'Test Reader',
        email: 'reader@example.com',
        lastService: 'frontend'
      })
    })

    test('records an admin signing in to the admin service', async () => {
      const response = await signIn(
        userTokenHeader(makeToken({ roles: [roles.reader, roles.admin] })),
        { service: 'admin' }
      )

      expect(response.statusCode).toBe(204)
      expect(await person()).toMatchObject({ lastService: 'admin' })
    })

    test.each([
      ['an author', roles.author],
      ['an editor', roles.editor]
    ])(
      'records %s signing in to the admin service with no other role',
      async (_who, role) => {
        const response = await signIn(
          userTokenHeader(makeToken({ roles: [role] })),
          { service: 'admin' }
        )

        expect(response.statusCode).toBe(204)
        expect(await person()).toMatchObject({ lastService: 'admin' })
      }
    )

    test('uses preferred_username when the token has no email', async () => {
      await signIn(
        userTokenHeader(
          makeToken({
            email: undefined,
            preferred_username: 'Reader@Example.com'
          })
        )
      )

      expect(await person()).toMatchObject({ email: 'reader@example.com' })
    })

    test.each([
      ['no user token', {}, 401],
      ['a person with no role', userTokenHeader(makeToken({ roles: [] })), 403]
    ])('refuses %s and records nothing', async (_name, headers, statusCode) => {
      const response = await signIn(headers)

      expect(response.statusCode).toBe(statusCode)
      expect(await person()).toBeNull()
    })

    test.each([
      ['an unknown service', { service: 'elsewhere' }],
      ['no service', {}]
    ])('refuses %s with 400', async (_name, payload) => {
      const response = await signIn(userTokenHeader(makeToken()), payload)

      expect(response.statusCode).toBe(400)
      expect(await person()).toBeNull()
    })
  })

  describe('POST /people/search', () => {
    const adminOid = '00000000-0000-4000-8000-000000000002'
    const adminToken = () =>
      userTokenHeader(
        makeToken({ oid: adminOid, roles: [roles.reader, roles.admin] })
      )
    const find = (email, headers = adminToken()) =>
      server.inject({
        method: 'POST',
        url: '/people/search',
        headers,
        payload: { email }
      })

    beforeEach(async () => {
      await recordSignIn(db, {
        oid: '00000000-0000-4000-8000-000000000001',
        name: 'Test Reader',
        email: 'reader@example.com',
        service: 'frontend',
        now: new Date('2026-01-02T09:00:00Z')
      })
    })

    test('finds a person by email, whatever its case', async () => {
      const response = await find('Reader@Example.com')

      expect(response.statusCode).toBe(200)
      expect(response.result).toEqual([
        {
          oid: '00000000-0000-4000-8000-000000000001',
          name: 'Test Reader',
          email: 'reader@example.com',
          lastSignInAt: new Date('2026-01-02T09:00:00Z')
        }
      ])
      expect(JSON.parse(response.payload)[0].lastSignInAt).toBe(
        '2026-01-02T09:00:00.000Z'
      )
    })

    test('answers an empty list when nobody signed in with that email', async () => {
      const response = await find('someone@example.com')

      expect(response.statusCode).toBe(200)
      expect(response.result).toEqual([])
    })

    test("sends a person-search audit event, with the admin's object ID and the email searched for", async () => {
      await find('Reader@Example.com')

      expect(audit).toHaveBeenCalledTimes(1)
      expect(audit).toHaveBeenCalledWith({
        event: 'person-search',
        service: 'backend',
        oid: adminOid,
        searchedEmail: 'reader@example.com',
        found: 1
      })
    })

    test('audits a search that finds nobody too', async () => {
      await find('someone@example.com')

      expect(audit).toHaveBeenCalledWith(
        expect.objectContaining({
          searchedEmail: 'someone@example.com',
          found: 0
        })
      )
    })

    test.each([
      ['no user token', {}, 401],
      ['a reader', userTokenHeader(makeToken()), 403],
      ['a person with no role', userTokenHeader(makeToken({ roles: [] })), 403]
    ])('refuses %s, and audits nothing', async (_name, headers, statusCode) => {
      const response = await find('reader@example.com', headers)

      expect(response.statusCode).toBe(statusCode)
      expect(response.payload).not.toContain('reader@example.com')
      expect(audit).not.toHaveBeenCalled()
    })

    test.each([
      ['no email', {}],
      ['something that is not an email', { email: 'reader' }],
      ['a query operator', { email: { $ne: 'x' } }]
    ])('refuses %s with 400', async (_name, payload) => {
      const response = await server.inject({
        method: 'POST',
        url: '/people/search',
        headers: adminToken(),
        payload
      })

      expect(response.statusCode).toBe(400)
      expect(audit).not.toHaveBeenCalled()
    })

    test('no longer answers a search by URL', async () => {
      const response = await server.inject({
        url: '/people?email=reader%40example.com',
        headers: adminToken()
      })

      expect(response.statusCode).toBe(404)
    })
  })
})
