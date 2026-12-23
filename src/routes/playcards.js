import Boom from '@hapi/boom'
import Joi from 'joi'

import { viewParts } from '#/routes/content.js'
import {
  PlaycardRefused,
  cardEvents,
  deletePlaycard,
  getPlaycard,
  listPlaycards,
  previewView,
  saveFields,
  sendPlaycard,
  startPlaycard,
  statuses
} from '#/services/playcards.js'
import { requireRole, roles } from '#/plugins/user-token.js'

const writers = requireRole(roles.author, roles.editor)
const params = Joi.object({ id: Joi.string().guid().required() })
const revision = Joi.number().integer().min(1).required()

// A refusal answers with its status and plain message, and each field's problem, for the admin
// service to show as they are
async function refusing(work) {
  try {
    return await work()
  } catch (error) {
    if (!(error instanceof PlaycardRefused)) {
      throw error
    }
    const refused = new Boom.Boom(error.message, {
      statusCode: error.statusCode
    })
    if (error.problems) {
      refused.output.payload.problems = error.problems
    }
    if (error.stale) {
      refused.output.payload.stale = true
    }
    throw refused
  }
}

const using = (request) => ({ logger: request.logger })

export const playcards = [
  {
    method: 'GET',
    path: '/playcards',
    options: {
      pre: [writers],
      validate: {
        query: Joi.object({
          status: Joi.string().valid(...statuses),
          author: Joi.string().valid('me')
        })
      }
    },
    handler: (request) =>
      listPlaycards(request.db, request.pre.user, request.query)
  },
  {
    method: 'POST',
    path: '/playcards',
    options: { pre: [writers] },
    async handler(request, h) {
      const card = await refusing(() =>
        startPlaycard(request.db, request.pre.user, using(request))
      )
      return h.response(card).code(201)
    }
  },
  {
    method: 'GET',
    path: '/playcards/{id}',
    options: { pre: [writers], validate: { params } },
    handler: (request) =>
      refusing(() =>
        getPlaycard(request.db, request.pre.user, request.params.id)
      )
  },
  {
    method: 'PUT',
    path: '/playcards/{id}/fields',
    options: {
      pre: [writers],
      validate: {
        params,
        payload: Joi.object({ revision, fields: Joi.object().required() })
      }
    },
    handler: (request) =>
      refusing(() =>
        saveFields(
          request.db,
          request.pre.user,
          request.params.id,
          request.payload,
          using(request)
        )
      )
  },
  {
    method: 'POST',
    path: '/playcards/{id}/send',
    options: {
      pre: [writers],
      validate: { params, payload: Joi.object({ revision }) }
    },
    handler: (request) =>
      refusing(() =>
        sendPlaycard(
          request.db,
          request.pre.user,
          request.params.id,
          request.payload,
          using(request)
        )
      )
  },
  {
    // The revision is in the query, as a DELETE has no body
    method: 'DELETE',
    path: '/playcards/{id}',
    options: {
      pre: [writers],
      validate: { params, query: Joi.object({ revision }) }
    },
    async handler(request, h) {
      await refusing(() =>
        deletePlaycard(
          request.db,
          request.pre.user,
          request.params.id,
          request.query,
          using(request)
        )
      )
      return h.response().code(204)
    }
  },
  {
    // The frontend's preview: the card in the active version's view, for its author or an editor
    method: 'GET',
    path: '/playcards/{id}/view',
    options: {
      pre: [writers],
      validate: { params, query: Joi.object(viewParts) }
    },
    async handler(request) {
      const { item = [], kind = [] } = request.query
      const view = await refusing(() =>
        previewView(request.db, request.pre.user, request.params.id, {
          named: item,
          kinds: kind
        })
      )
      if (!view) {
        throw Boom.notFound('No content version is active')
      }
      return view
    }
  },
  {
    method: 'GET',
    path: '/playcards/{id}/events',
    options: {
      pre: [requireRole(roles.author, roles.editor, roles.admin)],
      validate: { params }
    },
    handler: (request) =>
      refusing(() =>
        cardEvents(request.db, request.pre.user, request.params.id)
      )
  }
]
