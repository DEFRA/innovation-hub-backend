import { generateKeyPairSync } from 'node:crypto'
import Hapi from '@hapi/hapi'
import Jwt from '@hapi/jwt'

import { requireRole, roles, userToken } from './user-token.js'

const issuer = 'https://made-up-tenant.example.com/v2.0'
const audience = 'made-up-client-id'

function makeKey(kid) {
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

const trustedKey = makeKey('trusted')
const otherKey = makeKey('other')

function makeToken(claims = {}, { key = trustedKey, ttlSec = 300 } = {}) {
  return Jwt.token.generate(
    {
      iss: issuer,
      aud: audience,
      oid: '00000000-0000-4000-8000-000000000001',
      name: 'Test Reader',
      roles: [roles.reader],
      ...claims
    },
    { key: key.privateKey, algorithm: 'RS256' },
    { header: { kid: key.kid }, ttlSec }
  )
}

const userTokenHeader = (token) => ({ 'x-user-token': `Bearer ${token}` })

describe('#userToken', () => {
  let jwksServer
  let server

  beforeAll(async () => {
    jwksServer = Hapi.server({ host: 'localhost', port: 0 })
    jwksServer.route({
      method: 'GET',
      path: '/keys',
      handler: () => ({ keys: [trustedKey.jwk] })
    })
    await jwksServer.start()

    server = Hapi.server()
    await server.register({
      plugin: userToken.plugin,
      options: { issuer, audience, jwksUri: `${jwksServer.info.uri}/keys` }
    })
    const handler = (request) => request.pre.user
    server.route([
      {
        method: 'POST',
        path: '/for-readers',
        options: { auth: false, pre: [requireRole(roles.reader, roles.admin)] },
        handler
      },
      {
        method: 'POST',
        path: '/for-admins',
        options: { auth: false, pre: [requireRole(roles.admin)] },
        handler
      }
    ])
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
    await jwksServer.stop({ timeout: 0 })
  })

  const post = (url, headers) => server.inject({ method: 'POST', url, headers })

  test('gives the route the person from a valid token', async () => {
    const response = await post('/for-readers', userTokenHeader(makeToken()))

    expect(response.statusCode).toBe(200)
    expect(response.result).toEqual({
      oid: '00000000-0000-4000-8000-000000000001',
      name: 'Test Reader',
      roles: [roles.reader]
    })
  })

  test('accepts any one of the allowed roles', async () => {
    const response = await post(
      '/for-readers',
      userTokenHeader(makeToken({ roles: [roles.admin] }))
    )

    expect(response.statusCode).toBe(200)
  })

  test('accepts an admin on an admin route', async () => {
    const response = await post(
      '/for-admins',
      userTokenHeader(makeToken({ roles: [roles.reader, roles.admin] }))
    )

    expect(response.statusCode).toBe(200)
  })

  test.each([
    ['a reader on an admin route', '/for-admins', makeToken()],
    ['a person with no roles', '/for-readers', makeToken({ roles: undefined })],
    [
      'a person with another role',
      '/for-readers',
      makeToken({ roles: ['Other.Role'] })
    ]
  ])('refuses %s with 403', async (_name, url, token) => {
    const response = await post(url, userTokenHeader(token))

    expect(response.statusCode).toBe(403)
  })

  test.each([
    ['no user token', {}],
    [
      'a token for another audience',
      userTokenHeader(makeToken({ aud: 'another-app' }))
    ],
    [
      'a token from another issuer',
      userTokenHeader(makeToken({ iss: 'https://elsewhere.example.com' }))
    ],
    ['an expired token', userTokenHeader(makeToken({}, { ttlSec: -60 }))],
    [
      'a key the issuer does not publish',
      userTokenHeader(makeToken({}, { key: otherKey }))
    ],
    [
      'a token without an object ID',
      userTokenHeader(makeToken({ oid: undefined }))
    ],
    ['a token without the Bearer scheme', { 'x-user-token': makeToken() }],
    [
      'a token in the Authorization header instead',
      { authorization: `Bearer ${makeToken()}` }
    ]
  ])('refuses %s with 401', async (_name, headers) => {
    const response = await post('/for-readers', headers)

    expect(response.statusCode).toBe(401)
  })
})
