import Hapi from '@hapi/hapi'
import { MongoClient } from 'mongodb'

import { seedFixturesOnStart } from './seed-fixtures.js'
import {
  prepareContentVersions,
  findActiveContentVersion
} from '#/services/content-versions.js'

// The fixture media go to a stand-in bucket.
vi.mock('#/common/helpers/media-store.js', async (importOriginal) => ({
  ...(await importOriginal()),
  getMediaStore: () => ({ putMediaFile: async () => ({ written: true }) })
}))

describe('#seedFixturesOnStart', () => {
  let client
  let db

  beforeAll(async () => {
    client = await MongoClient.connect(globalThis.__MONGO_URI__)
    db = client.db('seed-fixtures-plugin-test')
  })

  beforeEach(async () => {
    await db.dropDatabase()
    await prepareContentVersions(db)
  })

  afterAll(async () => {
    await client.close()
  })

  async function startServer(options) {
    const server = Hapi.server()
    // Stands in for the mongodb plugin, which this plugin depends on.
    await server.register({
      plugin: {
        name: 'mongodb',
        register(srv) {
          srv.decorate('server', 'db', db)
          // Real locking is tested with the seeding service; here the lock is always free.
          srv.decorate('server', 'locker', {
            lock: async () => ({ free: async () => true })
          })
          srv.decorate('server', 'logger', { info: vi.fn(), error: vi.fn() })
        }
      }
    })
    await server.register({ plugin: seedFixturesOnStart.plugin, options })
    await server.initialize()
    return server
  }

  test.each(['local', 'dev'])(
    'seeds fixtures on start in %s when on',
    async (cdpEnvironment) => {
      const server = await startServer({ enabled: true, cdpEnvironment })

      expect(await findActiveContentVersion(db)).toMatchObject({
        source: 'fixture'
      })
      await server.stop()
    }
  )

  test('seeds nothing when off', async () => {
    const server = await startServer({
      enabled: false,
      cdpEnvironment: 'local'
    })

    expect(await findActiveContentVersion(db)).toBeNull()
    await server.stop()
  })

  test.each(['test', 'perf-test', 'ext-test', 'prod'])(
    'refuses to start in %s with fixtures on',
    async (cdpEnvironment) => {
      await expect(
        startServer({ enabled: true, cdpEnvironment })
      ).rejects.toThrow(/SEED_FIXTURES must be off/)
      expect(await findActiveContentVersion(db)).toBeNull()
    }
  )

  test('starts normally in prod with fixtures off', async () => {
    const server = await startServer({ enabled: false, cdpEnvironment: 'prod' })

    expect(await findActiveContentVersion(db)).toBeNull()
    await server.stop()
  })
})
