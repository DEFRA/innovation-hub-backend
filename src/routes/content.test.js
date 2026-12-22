import Hapi from '@hapi/hapi'
import { MongoClient } from 'mongodb'

import { content } from './content.js'
import {
  activateContentVersion,
  completeContentVersion,
  createContentVersion,
  prepareContentVersions
} from '#/services/content-versions.js'

describe('GET /content/active', () => {
  let client
  let db
  let server

  beforeAll(async () => {
    client = await MongoClient.connect(globalThis.__MONGO_URI__)
    db = client.db('content-route-test')
    server = Hapi.server()
    server.decorate('request', 'db', () => db, { apply: true })
    server.route(content)
    await server.initialize()
  })

  beforeEach(async () => {
    await db.dropDatabase()
    await prepareContentVersions(db)
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
    await client.close()
  })

  test('returns the active version', async () => {
    const createdAt = new Date('2026-01-01T00:00:00Z')
    await createContentVersion(db, {
      id: 'v1',
      source: 'fixture',
      now: createdAt
    })
    await completeContentVersion(db, 'v1')
    await activateContentVersion(db, 'v1', { switchedBy: 'seed' })

    const response = await server.inject({ url: '/content/active' })

    expect(response.statusCode).toBe(200)
    expect(JSON.parse(response.payload)).toEqual({
      id: 'v1',
      source: 'fixture',
      createdAt: '2026-01-01T00:00:00.000Z',
      status: 'complete',
      active: true
    })
  })

  test('answers 404 when no version is active', async () => {
    const response = await server.inject({ url: '/content/active' })

    expect(response.statusCode).toBe(404)
  })
})
