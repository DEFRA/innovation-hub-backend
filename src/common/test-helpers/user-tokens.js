import { generateKeyPairSync } from 'node:crypto'
import Hapi from '@hapi/hapi'
import Jwt from '@hapi/jwt'

import { roles } from '#/plugins/user-token.js'

// Made-up signing keys and claims, standing in for Entra in tests
export const issuer = 'https://made-up-tenant.example.com/v2.0'
export const audience = 'made-up-client-id'

export function makeKey(kid) {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048
  })
  return {
    kid,
    privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    jwk: {
      ...publicKey.export({ format: 'jwk' }),
      kid,
      alg: 'RS256',
      use: 'sig'
    }
  }
}

export const trustedKey = makeKey('trusted')

export function makeToken(
  claims = {},
  { key = trustedKey, ttlSec = 300 } = {}
) {
  return Jwt.token.generate(
    {
      iss: issuer,
      aud: audience,
      oid: '00000000-0000-4000-8000-000000000001',
      name: 'Test Reader',
      email: 'reader@example.com',
      roles: [roles.reader],
      ...claims
    },
    { key: key.privateKey, algorithm: 'RS256' },
    { header: { kid: key.kid }, ttlSec }
  )
}

export const userTokenHeader = (token) => ({
  'x-user-token': `Bearer ${token}`
})

/**
 * Serves the trusted key as a JWKS on a free local port. Stop it after the tests.
 */
export async function startJwksServer() {
  const server = Hapi.server({ host: 'localhost', port: 0 })
  server.route({
    method: 'GET',
    path: '/keys',
    handler: () => ({ keys: [trustedKey.jwk] })
  })
  await server.start()

  return { server, jwksUri: `${server.info.uri}/keys` }
}
