import { audit } from '@defra/cdp-auditing'
import Hapi from '@hapi/hapi'
import { MongoClient } from 'mongodb'
import { LockManager } from 'mongo-locks'

import { content } from './content.js'
import { roles, userToken } from '#/plugins/user-token.js'
import {
  activateContentVersion,
  completeContentVersion,
  contentLock,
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

vi.mock('@defra/cdp-auditing', () => ({ audit: vi.fn() }))

describe('PUT /content/state', () => {
  let client
  let db
  let jwksServer
  let locker
  let server

  const admin = () =>
    userTokenHeader(
      makeToken({ oid: 'admin-oid', roles: [roles.reader, roles.admin] })
    )

  beforeAll(async () => {
    client = await MongoClient.connect(globalThis.__MONGO_URI__)
    db = client.db('content-state-route-test')
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }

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
    server.decorate('request', 'locker', () => locker, { apply: true })
    server.decorate('request', 'logger', logger)
    server.route(content)
    await server.initialize()
  })

  beforeEach(async () => {
    vi.clearAllMocks()
    await db.dropDatabase()
    // The locker makes its unique index when made, so after each drop
    locker = new LockManager(db.collection('mongo-locks'))
    await prepareContentVersions(db)
    for (const id of ['v1', 'v2']) {
      await createContentVersion(db, { id, source: 'fixture' })
      await completeContentVersion(db, id)
    }
    await createContentVersion(db, { id: 'v3', source: 'import' })
    await activateContentVersion(db, 'v2', { switchedBy: 'import' })
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
    await jwksServer.stop({ timeout: 0 })
    await client.close()
  })

  const put = (payload, headers = admin()) =>
    server.inject({ method: 'PUT', url: '/content/state', payload, headers })
  const activeId = async () =>
    JSON.parse((await server.inject({ url: '/content/active' })).payload).id

  test('makes a kept version active for an admin', async () => {
    const response = await put({ versionId: 'v1' })

    expect(response.statusCode).toBe(204)
    expect(await activeId()).toBe('v1')
    expect(audit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        event: 'content-version-activated',
        oid: 'admin-oid',
        versionId: 'v1',
        replacedVersionId: 'v2'
      })
    )
  })

  test.each([
    ['an unknown version', { versionId: 'v9' }, 404],
    ['a version not complete', { versionId: 'v3' }, 409],
    ['no version', {}, 400]
  ])('refuses %s', async (_case, payload, status) => {
    expect((await put(payload)).statusCode).toBe(status)
    expect(await activeId()).toBe('v2')
  })

  test('refuses while an import is running', async () => {
    const importLock = await locker.lock(contentLock)

    const response = await put({ versionId: 'v1' })

    expect(response.statusCode).toBe(409)
    expect(JSON.parse(response.payload).message).toBe('An import is running')
    expect(await activeId()).toBe('v2')
    await importLock.free()
  })

  test.each([
    ['without a user token', {}, 401],
    ['for a reader', userTokenHeader(makeToken()), 403]
  ])('refuses %s', async (_case, headers, status) => {
    expect((await put({ versionId: 'v1' }, headers)).statusCode).toBe(status)
    expect(await activeId()).toBe('v2')
  })
})
