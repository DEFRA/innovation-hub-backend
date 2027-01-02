import Boom from '@hapi/boom'
import Joi from 'joi'

import { mediaPath, pagePath } from '#/content/kinds/fields.js'
import { kindNames } from '#/content/kinds/index.js'
import {
  findActiveItem,
  findActiveMediaFile,
  findActivePath,
  listActiveItems,
  readActiveView
} from '#/services/content-items.js'
import {
  SwitchRefused,
  findActiveContentVersion,
  listContentVersions,
  switchContentVersion
} from '#/services/content-versions.js'
import { config } from '#/config.js'
import { startFilters } from '#/services/filters.js'
import { requireRole, roles } from '#/plugins/user-token.js'
import {
  AuthoringRefused,
  authoringState,
  switchAuthoringOn
} from '#/services/authoring-switch.js'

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

// A named item for GET /content/view: <kind>/<key>
const namedItem = Joi.string()
  .max(200)
  .custom((value, helpers) => {
    const [itemKind, itemKey, ...rest] = value.split('/')
    if (
      rest.length ||
      kind.validate(itemKind).error ||
      key.validate(itemKey).error
    ) {
      return helpers.error('any.invalid')
    }
    return { kind: itemKind, key: itemKey }
  })
  .messages({
    'any.invalid': '{{#label}} must be <kind>/<key> of a known kind'
  })
const viewLimit = 20

/** The items and kinds a page reads with its own, as GET /content/view and a preview take them. */
export const viewParts = {
  item: Joi.array().items(namedItem).single().max(viewLimit),
  kind: Joi.array().items(kind.optional()).single().unique().max(viewLimit)
}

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
    // Whether card writing is switched on (research R4): editors see it, as approving needs it
    method: 'GET',
    path: '/content/authoring',
    options: { pre: [requireRole(roles.admin, roles.editor)] },
    handler: (request) => authoringState(request.db)
  },
  {
    // An admin switches card writing on, once: the active version's cards are carried in
    method: 'POST',
    path: '/content/authoring',
    options: { pre: [requireRole(roles.admin)] },
    async handler(request) {
      const { locker, logger } = request
      let state
      try {
        state = await switchAuthoringOn(request.db, {
          locker,
          logger,
          oid: request.pre.user.oid
        })
      } catch (error) {
        if (!(error instanceof AuthoringRefused)) throw error
        throw Boom.conflict(error.message)
      }

      // The cards just carried in start with the values the pack holds for them. Card writing is
      // on whatever happens here: a failure is tried again when the service next starts
      if (config.get('findAnIdeaEnabled')) {
        try {
          await startFilters(request.db, { locker, logger })
        } catch (error) {
          logger.error(error, 'The filter lists were not started')
        }
      }
      return state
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
    // Everything one page needs, from one version: the item at its address, named items and
    // whole kinds. An old address answers with where to send the reader instead.
    method: 'GET',
    path: '/content/view',
    options: {
      validate: {
        query: Joi.object({
          path: Joi.string().max(200),
          ...viewParts
        }).or('path', 'item', 'kind')
      }
    },
    handler: async (request) => {
      const { path, item = [], kind: kinds = [] } = request.query

      if (path !== undefined && pagePath.validate(path).error) {
        throw Boom.notFound('Neither a current nor an old address')
      }

      const view = await readActiveView(request.db, {
        path,
        named: item,
        kinds
      })

      if (!view) {
        throw noActiveVersion()
      }
      if (view.notFound) {
        throw Boom.notFound('Neither a current nor an old address')
      }

      return view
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
