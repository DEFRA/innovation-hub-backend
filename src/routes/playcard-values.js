import Joi from 'joi'

import { filterName } from '#/routes/filters.js'
import { params, refusing, revision } from '#/routes/playcards.js'
import { keyPattern, mostValues } from '#/services/filters.js'
import { listWithoutValue, setValues } from '#/services/playcards.js'
import { requireRole, roles } from '#/plugins/user-token.js'

const editors = requireRole(roles.editor)
const keys = (most) =>
  Joi.array().items(Joi.string().pattern(keyPattern)).unique().max(most)

/** What a card is about, which editors set for the filters of "Find an idea" (spec 005). */
export const playcardValues = [
  {
    method: 'PUT',
    path: '/playcards/{id}/values',
    options: {
      pre: [editors],
      validate: {
        params,
        payload: Joi.object({
          revision,
          group: keys(mostValues).required(),
          theme: keys(mostValues).required(),
          // The main mission, then the second
          mission: keys(2).required(),
          status: keys(1).required()
        })
      }
    },
    handler: (request) =>
      refusing(() =>
        setValues(
          request.db,
          request.pre.user,
          request.params.id,
          request.payload,
          { logger: request.logger }
        )
      )
  },
  {
    method: 'GET',
    path: '/playcards/without/{filter}',
    options: {
      pre: [editors],
      validate: { params: Joi.object({ filter: filterName.required() }) }
    },
    handler: (request) => listWithoutValue(request.db, request.params.filter)
  }
]
