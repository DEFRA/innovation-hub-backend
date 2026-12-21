import Hapi from '@hapi/hapi'

import { requireRole, roles, userToken } from './user-token.js'
import {
  audience,
  issuer,
  makeKey,
  makeToken,
  startJwksServer,
  userTokenHeader
} from '#/common/test-helpers/user-tokens.js'

const otherKey = makeKey('other')

describe('#userToken', () => {
  let jwksServer
  let server

  beforeAll(async () => {
    const jwks = await startJwksServer()
    jwksServer = jwks.server

    server = Hapi.server()
    await server.register({
      plugin: userToken.plugin,
      options: { issuer, audience, jwksUri: jwks.jwksUri }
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
      email: 'reader@example.com',
      roles: [roles.reader]
    })
  })

  test('takes the email from preferred_username when there is no email claim', async () => {
    const response = await post(
      '/for-readers',
      userTokenHeader(
        makeToken({
          email: undefined,
          preferred_username: 'Reader@Example.com'
        })
      )
    )

    expect(response.result.email).toBe('Reader@Example.com')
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
