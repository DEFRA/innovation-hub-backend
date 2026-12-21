import Boom from '@hapi/boom'

import { findActiveContentVersion } from '#/services/content-versions.js'

export const content = [
  {
    method: 'GET',
    path: '/content/active',
    handler: async (request) => {
      const version = await findActiveContentVersion(request.db)

      if (!version) {
        throw Boom.notFound('No content version is active')
      }

      return version
    }
  }
]
