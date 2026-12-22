import { inspect } from 'node:util'
import Hapi from '@hapi/hapi'
import Joi from 'joi'

import { failAction } from './fail-action.js'

const logger = vi.hoisted(() => ({ warn: vi.fn() }))

vi.mock('./logging/logger.js', () => ({ createLogger: () => logger }))

describe('#fail-action', () => {
  test('Should throw expected error', () => {
    const mockRequest = {}
    const mockToolkit = {}
    const mockError = Error('Something terrible has happened!')

    expect(() => failAction(mockRequest, mockToolkit, mockError)).toThrow(
      'Something terrible has happened!'
    )
  })

  test('logs why a request was refused, but not the values sent', async () => {
    const server = Hapi.server({ routes: { validate: { failAction } } })
    server.route({
      method: 'POST',
      path: '/test',
      options: {
        validate: { payload: Joi.object({ email: Joi.string().email() }) }
      },
      handler: () => null
    })
    await server.initialize()

    const response = await server.inject({
      method: 'POST',
      url: '/test',
      payload: { email: 'not-an-email@example' }
    })

    expect(response.statusCode).toBe(400)
    expect(logger.warn).toHaveBeenCalledTimes(1)
    const logged = inspect(logger.warn.mock.calls[0], { depth: null })
    expect(logged).toContain('"email" must be a valid email')
    expect(logged).not.toContain('not-an-email@example')
  })
})
