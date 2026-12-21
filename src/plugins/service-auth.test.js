import { generateKeyPairSync } from 'node:crypto'
import Hapi from '@hapi/hapi'
import Jwt from '@hapi/jwt'

import { serviceAuth } from './service-auth.js'

const awsAccount = '111111111111'
const issuer = 'https://made-up-issuer.example.com'
const audience = 'innovation-hub-backend'
const roleFor = (service) => `arn:aws:iam::${awsAccount}:role/${service}`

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
      sub: roleFor('innovation-hub-frontend'),
      ...claims
    },
    { key: key.privateKey, algorithm: 'RS256' },
    { header: { kid: key.kid }, ttlSec }
  )
}

async function makeServer(options) {
  const server = Hapi.server()
  await server.register({ plugin: serviceAuth.plugin, options })
  server.route([
    {
      method: 'GET',
      path: '/protected',
      handler: (request) => ({ caller: request.auth.credentials.caller })
    },
    {
      method: 'GET',
      path: '/open',
      options: { auth: false },
      handler: () => ({ open: true })
    }
  ])
  await server.initialize()
  return server
}

const bearer = (token) => ({ authorization: `Bearer ${token}` })

describe('#serviceAuth with web identity tokens', () => {
  let jwksServer
  let server

  beforeAll(async () => {
    jwksServer = Hapi.server({ host: 'localhost', port: 0 })
    jwksServer.route({
      method: 'GET',
      path: '/.well-known/jwks.json',
      handler: () => ({ keys: [trustedKey.jwk] })
    })
    await jwksServer.start()

    server = await makeServer({
      audience,
      issuer,
      jwksUri: `${jwksServer.info.uri}/.well-known/jwks.json`,
      awsAccount,
      allowedCallers: ['innovation-hub-frontend', 'innovation-hub-admin'],
      developmentToken: null,
      cdpEnvironment: 'dev'
    })
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
    await jwksServer.stop({ timeout: 0 })
  })

  test.each(['innovation-hub-frontend', 'innovation-hub-admin'])(
    'accepts a valid token from %s',
    async (caller) => {
      const response = await server.inject({
        url: '/protected',
        headers: bearer(makeToken({ sub: roleFor(caller) }))
      })

      expect(response.statusCode).toBe(200)
      expect(response.result).toEqual({ caller })
    }
  )

  test.each([
    ['another service', makeToken({ sub: roleFor('some-other-service') })],
    [
      'an allowed service in another AWS account',
      makeToken({
        sub: 'arn:aws:iam::222222222222:role/innovation-hub-frontend'
      })
    ],
    ['another audience', makeToken({ aud: 'some-other-backend' })],
    ['another issuer', makeToken({ iss: 'https://someone-else.example.com' })],
    ['an expired token', makeToken({}, { ttlSec: -60 })],
    ['a key the issuer does not publish', makeToken({}, { key: otherKey })],
    ['a token that is not a JWT', 'not-a-token']
  ])('refuses %s', async (_name, token) => {
    const response = await server.inject({
      url: '/protected',
      headers: bearer(token)
    })

    expect(response.statusCode).toBe(401)
  })

  test('refuses a request with no token', async () => {
    const response = await server.inject({ url: '/protected' })

    expect(response.statusCode).toBe(401)
  })

  test('lets routes opt out with auth: false', async () => {
    const response = await server.inject({ url: '/open' })

    expect(response.statusCode).toBe(200)
  })

  test('refuses to start without the CDP settings', async () => {
    await expect(
      makeServer({
        audience,
        issuer: null,
        jwksUri: null,
        awsAccount: null,
        allowedCallers: ['innovation-hub-frontend'],
        developmentToken: null,
        cdpEnvironment: 'local'
      })
    ).rejects.toThrow(/CDP_JWT_ISSUER/)
  })
})

describe('#serviceAuth with the local development token', () => {
  const options = {
    audience,
    issuer: null,
    jwksUri: null,
    awsAccount: null,
    allowedCallers: ['innovation-hub-frontend'],
    developmentToken: 'made-up-development-token',
    cdpEnvironment: 'local'
  }
  let server

  beforeAll(async () => {
    server = await makeServer(options)
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  test('accepts the development token', async () => {
    const response = await server.inject({
      url: '/protected',
      headers: bearer('made-up-development-token')
    })

    expect(response.statusCode).toBe(200)
    expect(response.result).toEqual({ caller: 'local-development' })
  })

  test.each([
    ['a different token', bearer('wrong-token')],
    ['no token', {}]
  ])('refuses %s', async (_name, headers) => {
    const response = await server.inject({ url: '/protected', headers })

    expect(response.statusCode).toBe(401)
  })

  test.each(['dev', 'test', 'prod'])(
    'refuses to start in the %s environment',
    async (cdpEnvironment) => {
      await expect(makeServer({ ...options, cdpEnvironment })).rejects.toThrow(
        /local development only/
      )
    }
  )
})
