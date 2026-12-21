import Hapi from '@hapi/hapi'
import Boom from '@hapi/boom'

import { securityHeaders } from './security-headers.js'

describe('#securityHeaders', () => {
  let server

  beforeAll(async () => {
    server = Hapi.server()
    await server.register(securityHeaders)
    server.route([
      { method: 'GET', path: '/ok', handler: () => ({ message: 'success' }) },
      {
        method: 'GET',
        path: '/empty',
        handler: (_request, h) => h.response().code(204)
      },
      { method: 'GET', path: '/forbidden', handler: () => Boom.forbidden() },
      {
        method: 'GET',
        path: '/broken',
        handler: () => {
          throw new Error('Something went wrong')
        }
      }
    ])
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  test.each([
    ['a successful response', '/ok', 200],
    ['an empty response', '/empty', 204],
    ['an error response', '/forbidden', 403],
    ['an unhandled error', '/broken', 500],
    ['an unknown path', '/not-a-route', 404]
  ])('adds noindex to %s', async (_name, url, statusCode) => {
    const response = await server.inject({ method: 'GET', url })

    expect(response.statusCode).toBe(statusCode)
    expect(response.headers['x-robots-tag']).toBe('noindex, nofollow')
  })
})
