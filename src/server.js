import Hapi from '@hapi/hapi'

import { secureContext } from '@defra/hapi-secure-context'

import { config } from '#/config.js'
import { router } from '#/plugins/router.js'
import { requestLogger } from '#/plugins/request-logger.js'
import { mongoDb } from '#/plugins/mongodb.js'
import { failAction } from '#/common/helpers/fail-action.js'
import { pulse } from '#/plugins/pulse.js'
import { requestTracing } from '#/plugins/request-tracing.js'
import { securityHeaders } from '#/plugins/security-headers.js'
import { serviceAuth } from '#/plugins/service-auth.js'
import { userToken } from '#/plugins/user-token.js'
import { seedFixturesOnStart } from '#/plugins/seed-fixtures.js'
import { findAnIdea } from '#/plugins/find-an-idea.js'
import { editThePack } from '#/plugins/edit-the-pack.js'
import { useGlobalAgentsForWreck } from '#/common/helpers/proxy.js'
import { metrics } from '@defra/cdp-metrics'

export async function createServer() {
  useGlobalAgentsForWreck()

  const server = Hapi.server({
    host: config.get('host'),
    port: config.get('port'),
    routes: {
      validate: {
        options: {
          abortEarly: false
        },
        failAction
      },
      security: {
        hsts: {
          maxAge: 31536000,
          includeSubDomains: true,
          preload: false
        },
        xss: 'enabled',
        noSniff: true,
        xframe: true
      }
    },
    router: {
      stripTrailingSlash: true
    }
  })

  // Hapi Plugins:
  // requestLogger  - automatically logs incoming requests
  // requestTracing - trace header logging and propagation
  // securityHeaders - X-Robots-Tag: noindex on every response
  // serviceAuth    - every route needs a token from an allowed calling service, unless auth: false
  // userToken      - the person's Entra token, for routes that check roles with requireRole
  // secureContext  - loads CA certificates from environment config
  // pulse          - provides shutdown handlers
  // mongoDb        - sets up mongo connection pool and attaches to `server` and `request` objects
  // seedFixtures   - seeds made-up content at start-up when SEED_FIXTURES is on (local and dev only)
  // router         - routes used in the app
  // findAnIdea     - the routes of "Find an idea", when FIND_AN_IDEA_ENABLED is on
  // editThePack    - the routes for editing the rest of the pack, when EDIT_THE_PACK_ENABLED is on
  await server.register([
    requestLogger,
    requestTracing,
    securityHeaders,
    metrics,
    secureContext,
    pulse,
    {
      plugin: mongoDb,
      options: config.get('mongo')
    },
    {
      plugin: seedFixturesOnStart.plugin,
      options: {
        enabled: config.get('seedFixtures'),
        cdpEnvironment: config.get('cdpEnvironment')
      }
    },
    {
      plugin: serviceAuth.plugin,
      options: {
        ...config.get('serviceAuth'),
        cdpEnvironment: config.get('cdpEnvironment')
      }
    },
    {
      plugin: userToken.plugin,
      options: config.get('userToken')
    },
    router,
    {
      plugin: findAnIdea.plugin,
      options: { enabled: config.get('findAnIdeaEnabled') }
    },
    {
      plugin: editThePack.plugin,
      options: { enabled: config.get('editThePackEnabled') }
    }
  ])

  return server
}
