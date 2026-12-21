const noIndex = 'noindex, nofollow'

/**
 * Keeps every response out of search engines, including errors and 404s.
 * Errors are Boom objects, whose headers are set on `output` instead.
 */
export const securityHeaders = {
  plugin: {
    name: 'security-headers',
    register(server) {
      server.ext('onPreResponse', (request, h) => {
        const { response } = request

        if (response.isBoom) {
          response.output.headers['X-Robots-Tag'] = noIndex
        } else {
          response.header('X-Robots-Tag', noIndex)
        }

        return h.continue
      })
    }
  }
}
