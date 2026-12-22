import Hapi from '@hapi/hapi'
import { MongoClient } from 'mongodb'

import { content } from './content.js'
import { roles, userToken } from '#/plugins/user-token.js'
import {
  activateContentVersion,
  completeContentVersion,
  createContentVersion,
  prepareContentVersions
} from '#/services/content-versions.js'
import {
  audience,
  issuer,
  makeToken,
  startJwksServer,
  userTokenHeader
} from '#/common/test-helpers/user-tokens.js'

describe('GET /content/versions', () => {
  let client
  let db
  let jwksServer
  let server

  beforeAll(async () => {
    client = await MongoClient.connect(globalThis.__MONGO_URI__)
    db = client.db('content-versions-route-test')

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
    server.route(content)
    await server.initialize()
  })

  beforeEach(async () => {
    await db.dropDatabase()
    await prepareContentVersions(db)
    await createContentVersion(db, {
      id: 'v1',
      source: 'fixture',
      now: new Date('2026-01-01T00:00:00Z')
    })
    await completeContentVersion(db, 'v1')
    await activateContentVersion(db, 'v1', { switchedBy: 'seed' })
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
    await jwksServer.stop({ timeout: 0 })
    await client.close()
  })

  const list = (headers) => server.inject({ url: '/content/versions', headers })

  test('lists the kept versions for an admin', async () => {
    const response = await list(
      userTokenHeader(makeToken({ roles: [roles.reader, roles.admin] }))
    )

    expect(response.statusCode).toBe(200)
    expect(JSON.parse(response.payload)).toEqual([
      {
        id: 'v1',
        source: 'fixture',
        createdAt: '2026-01-01T00:00:00.000Z',
        contentDate: '2026-01-01T00:00:00.000Z',
        status: 'complete',
        active: true
      }
    ])
  })

  test.each([
    ['without a user token', {}, 401],
    ['for a reader', userTokenHeader(makeToken()), 403]
  ])('refuses %s', async (_case, headers, status) => {
    expect((await list(headers)).statusCode).toBe(status)
  })
})
