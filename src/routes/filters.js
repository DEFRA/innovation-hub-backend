import Boom from '@hapi/boom'
import Joi from 'joi'
import { audit } from '@defra/cdp-auditing'

import { filterNames } from '#/content/idea-search.js'
import {
  FilterRefused,
  addValue,
  keyPattern,
  listFilters,
  moveValue,
  nameLimit,
  updateValue
} from '#/services/filters.js'
import { requireRole, roles } from '#/plugins/user-token.js'

export const filterName = Joi.string().valid(...filterNames)
const key = Joi.string().pattern(keyPattern)
const name = Joi.string()
  .trim()
  .min(1)
  .max(nameLimit)
  .messages({
    'string.empty': 'Enter a name',
    'string.max': `The name must be ${nameLimit} characters or fewer`
  })

// A refusal the rules make answers with its own status and plain message
async function refusing(work) {
  try {
    return await work()
  } catch (error) {
    if (error instanceof FilterRefused) {
      throw new Boom.Boom(error.message, { statusCode: error.statusCode })
    }
    throw error
  }
}

function auditChange(request, event, details) {
  audit({
    event,
    service: 'backend',
    oid: request.pre.user.oid,
    filter: request.params.filter,
    ...details
  })
}

/** The lists behind the filters of "Find an idea", which admins keep (spec 005). */
export const filters = [
  {
    method: 'GET',
    path: '/filters',
    options: { pre: [requireRole(roles.editor, roles.admin)] },
    handler: (request) => listFilters(request.db)
  },
  {
    method: 'POST',
    path: '/filters/{filter}/values',
    options: {
      pre: [requireRole(roles.admin)],
      validate: {
        params: Joi.object({ filter: filterName.required() }),
        payload: Joi.object({ name: name.required() })
      }
    },
    async handler(request, h) {
      const value = await refusing(() =>
        addValue(request.db, request.params.filter, request.payload)
      )
      auditChange(request, 'filter-value-added', { key: value.key })
      return h.response(value).code(201)
    }
  },
  {
    method: 'PUT',
    path: '/filters/{filter}/values/{key}',
    options: {
      pre: [requireRole(roles.admin)],
      validate: {
        params: Joi.object({
          filter: filterName.required(),
          key: key.required()
        }),
        payload: Joi.object({
          name,
          retired: Joi.boolean(),
          move: Joi.string().valid('up', 'down')
        }).xor('name', 'retired', 'move')
      }
    },
    async handler(request) {
      const { filter, key: valueKey } = request.params
      const { move, ...changes } = request.payload
      const value = await refusing(() =>
        move
          ? moveValue(request.db, filter, valueKey, move)
          : updateValue(request.db, filter, valueKey, changes)
      )
      if (!value) {
        throw Boom.notFound('There is no such value')
      }
      auditChange(request, 'filter-value-changed', {
        key: value.key,
        change: Object.keys(request.payload)[0],
        retired: value.retired
      })
      return value
    }
  }
]
