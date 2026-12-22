import { getMediaStore } from '#/common/helpers/media-store.js'
import { seedFixtures } from '#/services/seed-fixtures.js'

const environmentsAllowingFixtures = ['local', 'dev']

/**
 * Seeds made-up fixture content at start-up when SEED_FIXTURES is on. Fixtures are for local
 * development and the dev environment only: the server refuses to start with them on anywhere
 * else.
 */
export const seedFixturesOnStart = {
  plugin: {
    name: 'seed-fixtures',
    dependencies: 'mongodb',
    register(server, { enabled, cdpEnvironment }) {
      if (!enabled) {
        return
      }

      if (!environmentsAllowingFixtures.includes(cdpEnvironment)) {
        throw new Error(
          `SEED_FIXTURES must be off in ${cdpEnvironment}: fixtures are for ${environmentsAllowingFixtures.join(' and ')} only`
        )
      }

      server.ext('onPreStart', () =>
        seedFixtures({
          db: server.db,
          locker: server.locker,
          logger: server.logger,
          mediaStore: getMediaStore()
        })
      )
    }
  }
}
