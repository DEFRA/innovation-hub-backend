import { timingSafeEqual } from 'node:crypto'
import Boom from '@hapi/boom'
import Jwt from '@hapi/jwt'

export const serviceAuthStrategy = 'service-token'

/**
 * Checks which service is calling: every route needs a web identity token from an allowed
 * caller unless it sets `auth: false`. See CDP docs: how-to/service-to-service-auth.md.
 *
 * Locally, AWS emulators cannot issue these tokens, so a shared development token can be
 * configured instead. That switch refuses to start in any CDP environment.
 */
export const serviceAuth = {
  plugin: {
    name: 'service-auth',
    async register(server, options) {
      if (options.developmentToken) {
        registerDevelopmentToken(server, options)
      } else {
        await registerWebIdentityToken(server, options)
      }

      server.auth.default(serviceAuthStrategy)
    }
  }
}

async function registerWebIdentityToken(server, options) {
  const { audience, issuer, jwksUri, awsAccount, allowedCallers } = options

  if (!issuer || !jwksUri || !awsAccount) {
    throw new Error(
      'Service auth needs CDP_JWT_ISSUER, CDP_JWT_JWKS_URI and AWS_ACCOUNT, or SERVICE_AUTH_DEVELOPMENT_TOKEN locally'
    )
  }

  const callerByRole = new Map(
    allowedCallers.map((caller) => [
      `arn:aws:iam::${awsAccount}:role/${caller}`,
      caller
    ])
  )

  await server.register(Jwt, { once: true })

  server.auth.strategy(serviceAuthStrategy, 'jwt', {
    keys: { uri: jwksUri, algorithms: ['RS256'] },
    verify: {
      aud: audience,
      iss: issuer,
      sub: false,
      nbf: true,
      exp: true,
      maxAgeSec: 900,
      timeSkewSec: 15
    },
    validate: (artifacts) => {
      const caller = callerByRole.get(artifacts.decoded.payload.sub)

      return caller
        ? { isValid: true, credentials: { caller } }
        : { isValid: false }
    }
  })
}

function registerDevelopmentToken(server, options) {
  if (options.cdpEnvironment !== 'local') {
    throw new Error(
      `SERVICE_AUTH_DEVELOPMENT_TOKEN is for local development only and must not be set in ${options.cdpEnvironment}`
    )
  }

  const expected = Buffer.from(`Bearer ${options.developmentToken}`)

  server.auth.scheme('development-token', () => ({
    authenticate(request, h) {
      const given = Buffer.from(request.headers.authorization ?? '')

      if (
        given.length !== expected.length ||
        !timingSafeEqual(given, expected)
      ) {
        throw Boom.unauthorized(null, 'Bearer')
      }

      return h.authenticated({ credentials: { caller: 'local-development' } })
    }
  }))

  server.auth.strategy(serviceAuthStrategy, 'development-token')
  server.logger?.warn('Service auth is using the local development token')
}
