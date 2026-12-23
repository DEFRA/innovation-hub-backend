import Boom from '@hapi/boom'
import Jwt from '@hapi/jwt'

export const userTokenStrategy = 'user-token'

export const roles = {
  reader: 'Innovation.Reader',
  admin: 'Innovation.Admin',
  // Writes playcards in the admin service, and changes their own
  author: 'Innovation.Author',
  // Reviews, places and publishes playcards
  editor: 'Innovation.Editor'
}

/**
 * Validates the person's Entra access token, which the calling service forwards as
 * `X-User-Token: Bearer <token>`. The route's own auth (the service token) proves which service
 * is calling; this proves who the person is and which app roles Entra gave them.
 * Locally the token comes from the sign-in stub; only the settings differ.
 */
export const userToken = {
  plugin: {
    name: 'user-token',
    async register(server, { issuer, jwksUri, audience }) {
      await server.register(Jwt, { once: true })

      server.auth.strategy(userTokenStrategy, 'jwt', {
        headerName: 'x-user-token',
        keys: { uri: jwksUri, algorithms: ['RS256'] },
        verify: {
          aud: audience,
          iss: issuer,
          sub: false,
          nbf: true,
          exp: true,
          timeSkewSec: 15
        },
        validate: (artifacts) => {
          const { oid, name, roles = [] } = artifacts.decoded.payload
          // Entra puts the email in `email` only when configured to; `preferred_username` is
          // the sign-in name, which for Defra accounts is the email address.
          const email =
            artifacts.decoded.payload.email ??
            artifacts.decoded.payload.preferred_username

          return typeof oid === 'string' && Array.isArray(roles)
            ? { isValid: true, credentials: { oid, name, email, roles } }
            : { isValid: false }
        }
      })
    }
  }
}

/**
 * A route prerequisite that needs a valid user token holding at least one of the given roles.
 * Answers 401 if the token is missing or invalid, and 403 if the person lacks the role, before
 * the handler runs. The person is then available as `request.pre.user`.
 *
 *   options: { pre: [requireRole(roles.admin)] }
 */
export function requireRole(...allowedRoles) {
  return {
    assign: 'user',
    async method(request) {
      const { credentials } = await request.server.auth.test(
        userTokenStrategy,
        request
      )

      if (!allowedRoles.some((role) => credentials.roles.includes(role))) {
        throw Boom.forbidden(
          'The signed-in person does not have the role needed'
        )
      }

      return credentials
    }
  }
}
