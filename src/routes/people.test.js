import Hapi from '@hapi/hapi'
import { MongoClient } from 'mongodb'

import { people } from './people.js'
import { createPeopleIndexes } from '#/services/people.js'
import { roles, userToken } from '#/plugins/user-token.js'
import {
  audience,
  issuer,
  makeToken,
  startJwksServer,
  userTokenHeader
} from '#/common/test-helpers/user-tokens.js'

describe('POST /people/sign-ins', () => {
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
    await db.dropDatabase()
    await createPeopleIndexes(db)
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
    await jwksServer.stop({ timeout: 0 })
    await client.close()
  })

  const signIn = (headers, payload = { service: 'frontend' }) =>
    server.inject({ method: 'POST', url: '/people/sign-ins', headers, payload })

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
