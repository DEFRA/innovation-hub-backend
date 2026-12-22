import Boom from '@hapi/boom'
import Joi from 'joi'

import { mediaPath, pagePath } from '#/content/kinds/fields.js'
import { kindNames } from '#/content/kinds/index.js'
import {
  findActiveItem,
  findActiveMediaFile,
  findActivePath,
  listActiveItems
} from '#/services/content-items.js'
import {
  SwitchRefused,
  findActiveContentVersion,
  listContentVersions,
  switchContentVersion
} from '#/services/content-versions.js'
import { requireRole, roles } from '#/plugins/user-token.js'

/**
 * Reads of the active content version, for the frontend. Each answers only from the active
 * version, and every item carries its `media` map, so a page needs no call per file.
 */

const kind = Joi.string()
  .valid(...kindNames)
  .required()
const key = Joi.string()
  .pattern(/^[a-z0-9-]{1,100}$/)
  .required()

const noActiveVersion = () => Boom.notFound('No content version is active')

export const content = [
  {
    method: 'GET',
    path: '/content/active',
    handler: async (request) => {
      const version = await findActiveContentVersion(request.db)

      if (!version) {
        throw noActiveVersion()
      }

      return version
    }
  },
  {
    // For the admin service's content page
    method: 'GET',
    path: '/content/versions',
    options: { pre: [requireRole(roles.admin)] },
    handler: (request) => listContentVersions(request.db)
  },
  {
    // An admin makes a kept, complete version active; readers see it on their next page
    method: 'PUT',
    path: '/content/state',
    options: {
      pre: [requireRole(roles.admin)],
      validate: {
        payload: Joi.object({ versionId: Joi.string().max(100).required() })
      }
    },
    async handler(request, h) {
      try {
        await switchContentVersion(request.db, request.payload.versionId, {
          locker: request.locker,
          logger: request.logger,
          oid: request.pre.user.oid
        })
      } catch (error) {
        if (!(error instanceof SwitchRefused)) throw error
        throw error.reason === 'not-found'
          ? Boom.notFound(error.message)
          : Boom.conflict(error.message)
      }

      return h.response().code(204)
    }
  },
  {
    method: 'GET',
    path: '/content/items/{kind}',
    options: { validate: { params: Joi.object({ kind }) } },
    handler: async (request) => {
      const found = await listActiveItems(request.db, request.params.kind)

      if (!found) {
        throw noActiveVersion()
      }

      return found
    }
  },
  {
    method: 'GET',
    path: '/content/items/{kind}/{key}',
    options: { validate: { params: Joi.object({ kind, key }) } },
    handler: async (request) => {
      const { kind, key } = request.params
      const item = await findActiveItem(request.db, kind, key)

      if (!item) {
        throw Boom.notFound('No such item in the active version')
      }

      return item
    }
  },
  {
    // The address comes without its leading slash, as path segments or URL-encoded. The home
    // page is the empty address. An address no page could have is simply not found.
    method: 'GET',
    path: '/content/paths/{path*}',
    handler: async (request) => {
      const path = `/${request.params.path ?? ''}`

      const found =
        !pagePath.validate(path).error &&
        (await findActivePath(request.db, path))

      if (!found) {
        throw Boom.notFound('Neither a current nor an old address')
      }

      return found
    }
  },
  {
    method: 'GET',
    path: '/content/media/{path*}',
    handler: async (request) => {
      const path = request.params.path ?? ''

      const found =
        !mediaPath.validate(path).error &&
        (await findActiveMediaFile(request.db, path))

      if (!found) {
        throw Boom.notFound('No such media path in the active version')
      }

      return found
    }
  }
]
