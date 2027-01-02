import Boom from '@hapi/boom'
import Joi from 'joi'

import { ideaNumber, mediaPath, token } from '#/content/kinds/fields.js'
import { viewParts } from '#/routes/content.js'
import { getMediaStore } from '#/common/helpers/media-store.js'
import {
  PlaycardRefused,
  approvePlaycard,
  cardEvents,
  deletePlaycard,
  discardChange,
  getPlaycard,
  findDrawing,
  listDrawings,
  listPlaces,
  listViews,
  listPlaycards,
  placePlaycard,
  returnPlaycard,
  previewView,
  saveFields,
  sendPlaycard,
  setHidden,
  startChange,
  startPlaycard,
  statuses
} from '#/services/playcards.js'
import { requireRole, roles } from '#/plugins/user-token.js'

const writers = requireRole(roles.author, roles.editor)
const editors = requireRole(roles.editor)
const editorsAndAdmins = requireRole(roles.editor, roles.admin)
export const params = Joi.object({ id: Joi.string().guid().required() })
export const revision = Joi.number().integer().min(1).required()

// A refusal answers with its status and plain message, and each field's problem, for the admin
// service to show as they are
export async function refusing(work) {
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
// What a step that publishes needs
const publishing = (request) => ({
  logger: request.logger,
  locker: request.locker,
  mediaStore: getMediaStore()
})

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
    method: 'POST',
    path: '/playcards/{id}/changes',
    options: {
      pre: [writers],
      validate: { params, payload: Joi.object({ revision }) }
    },
    async handler(request, h) {
      const card = await refusing(() =>
        startChange(
          request.db,
          request.pre.user,
          request.params.id,
          request.payload,
          using(request)
        )
      )
      return h.response(card).code(201)
    }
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
    // Discards a change not with an editor; the published card stays as it was
    method: 'DELETE',
    path: '/playcards/{id}/change',
    options: {
      pre: [writers],
      validate: { params, query: Joi.object({ revision }) }
    },
    async handler(request) {
      return refusing(() =>
        discardChange(
          request.db,
          request.pre.user,
          request.params.id,
          request.query,
          using(request)
        )
      )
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
  },
  {
    // The drawings an editor chooses a card's illustration from
    method: 'GET',
    path: '/playcards/illustrations',
    options: { pre: [editors] },
    handler: (request) => refusing(() => listDrawings(request.db))
  },
  {
    // One drawing, for the admin service to show an editor choosing among them
    method: 'GET',
    path: '/playcards/illustrations/{name}',
    options: {
      pre: [editors],
      validate: {
        params: Joi.object({
          name: Joi.string()
            .pattern(/^[0-9a-f]{64}\.svg$/)
            .required()
        })
      }
    },
    async handler(request, h) {
      const drawing = await refusing(() =>
        findDrawing(request.db, request.params.name)
      )
      if (!drawing) {
        throw Boom.notFound('No such drawing in the active version')
      }
      const body = await getMediaStore().readMediaFile(drawing.key)
      return h.response(body).type('image/svg+xml')
    }
  },
  {
    // The pack's other views a card can be added to
    method: 'GET',
    path: '/playcards/views',
    options: { pre: [editors] },
    handler: (request) => refusing(() => listViews(request.db))
  },
  {
    // Where each area takes a new card
    method: 'GET',
    path: '/playcards/areas',
    options: { pre: [editors] },
    handler: (request) => refusing(() => listPlaces(request.db))
  },
  {
    method: 'POST',
    path: '/playcards/{id}/return',
    options: {
      pre: [editors],
      validate: {
        params,
        payload: Joi.object({
          revision,
          comments: Joi.string().trim().min(1).max(2000).required()
        })
      }
    },
    handler: (request) =>
      refusing(() =>
        returnPlaycard(
          request.db,
          request.pre.user,
          request.params.id,
          request.payload,
          using(request)
        )
      )
  },
  {
    method: 'PUT',
    path: '/playcards/{id}/placement',
    options: {
      pre: [editors],
      validate: {
        params,
        payload: Joi.object({
          revision,
          area: token.required(),
          group: Joi.number().integer().min(0),
          position: Joi.number().integer().min(0),
          illustration: mediaPath.required(),
          people: Joi.array().items(token).unique().max(50),
          connected: Joi.array().items(ideaNumber).unique().max(50)
        })
      }
    },
    handler: (request) =>
      refusing(() =>
        placePlaycard(
          request.db,
          request.pre.user,
          request.params.id,
          request.payload,
          publishing(request)
        )
      )
  },
  {
    method: 'POST',
    path: '/playcards/{id}/approve',
    options: {
      pre: [editors],
      validate: { params, payload: Joi.object({ revision }) }
    },
    handler: (request) =>
      refusing(() =>
        approvePlaycard(
          request.db,
          request.pre.user,
          request.params.id,
          request.payload,
          publishing(request)
        )
      )
  },
  ...[
    ['hide', true],
    ['show', false]
  ].map(([action, hidden]) => ({
    method: 'POST',
    path: `/playcards/{id}/${action}`,
    options: {
      pre: [editorsAndAdmins],
      validate: { params, payload: Joi.object({ revision }) }
    },
    handler: (request) =>
      refusing(() =>
        setHidden(
          request.db,
          request.pre.user,
          request.params.id,
          { ...request.payload, hidden },
          publishing(request)
        )
      )
  }))
]
