import { audit } from '@defra/cdp-auditing'
import Hapi from '@hapi/hapi'
import { MongoClient } from 'mongodb'
import { LockManager } from 'mongo-locks'

import { content } from './content.js'
import { config } from '#/config.js'
import { roles, userToken } from '#/plugins/user-token.js'
import {
  activateContentVersion,
  completeContentVersion,
  contentLock,
  createContentVersion,
  prepareContentVersions
} from '#/services/content-versions.js'
import {
  insertContentItems,
  prepareContentItems
} from '#/services/content-items.js'
import {
  audience,
  issuer,
  makeToken,
  startJwksServer,
  userTokenHeader
} from '#/common/test-helpers/user-tokens.js'

vi.mock('@defra/cdp-auditing', () => ({ audit: vi.fn() }))

// Made-up content only
const madeUpExperiment = {
  kind: 'experiment',
  key: 'a-made-up-experiment',
  path: '/experiment/a-made-up-experiment',
  order: 0,
  data: {
    id: 1,
    area: 'made-up-wild',
    role: 'wildcard',
    title: 'A made-up experiment',
    example: { illustration: 'media/images/made-up.svg' }
  }
}

describe('/content/authoring', () => {
  let client
  let db
  let jwksServer
  let locker
  let server

  const as = (...withRoles) =>
    userTokenHeader(
      makeToken({ oid: 'admin-oid', roles: [roles.reader, ...withRoles] })
    )

  beforeAll(async () => {
    client = await MongoClient.connect(globalThis.__MONGO_URI__)
    db = client.db('content-authoring-route-test')
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }

    const jwks = await startJwksServer()
    jwksServer = jwks.server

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
    locker = new LockManager(db.collection('mongo-locks'))
    await prepareContentVersions(db)
    await prepareContentItems(db)
    await createContentVersion(db, { id: 'v1', source: 'fixture' })
    await insertContentItems(db, 'v1', [madeUpExperiment])
    await completeContentVersion(db, 'v1')
    await activateContentVersion(db, 'v1', { switchedBy: 'seed' })
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
    await jwksServer.stop({ timeout: 0 })
    await client.close()
  })

  const get = (headers) =>
    server.inject({ method: 'GET', url: '/content/authoring', headers })
  const post = (headers) =>
    server.inject({ method: 'POST', url: '/content/authoring', headers })

  test('says card writing is off until an admin switches it on, once', async () => {
    expect((await get(as(roles.editor))).result).toEqual({ on: false })

    const response = await post(as(roles.admin))

    expect(response.statusCode).toBe(200)
    expect(response.result).toMatchObject({
      on: true,
      by: { oid: 'admin-oid' }
    })
    expect((await get(as(roles.admin))).result.on).toBe(true)
    expect(await db.collection('playcards').countDocuments()).toBe(1)
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'authoring-switched-on',
        oid: 'admin-oid',
        cards: 1
      })
    )

    const again = await post(as(roles.admin))
    expect(again.statusCode).toBe(409)
    expect(again.result.message).toBe('Card writing is already switched on')
  })

  test('starts the filters of "Find an idea" from the pack, only when it is on', async () => {
    await post(as(roles.admin))
    expect(await db.collection('filterValues').countDocuments()).toBe(0)

    await db.collection('contentState').deleteOne({ _id: 'authoring' })
    config.set('findAnIdeaEnabled', true)
    try {
      expect((await post(as(roles.admin))).statusCode).toBe(200)
    } finally {
      config.set('findAnIdeaEnabled', false)
    }

    expect(
      await db.collection('playcards').findOne({ number: 1 })
    ).toMatchObject({ values: { status: ['new'] } })
  })

  test('waits for an import to finish', async () => {
    const importLock = await locker.lock(contentLock)

    expect((await post(as(roles.admin))).statusCode).toBe(409)
    await importLock.free()
  })

  test.each([
    ['GET', [roles.author]],
    ['GET', []],
    ['POST', [roles.editor]],
    ['POST', [roles.author]]
  ])('%s is refused to %j', async (method, withRoles) => {
    const response = await server.inject({
      method,
      url: '/content/authoring',
      headers: as(...withRoles)
    })

    expect(response.statusCode).toBe(403)
  })
})
