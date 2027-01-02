import Boom from '@hapi/boom'
import Joi from 'joi'

import { filterNames } from '#/content/idea-search.js'
import { keyPattern, mostValues } from '#/services/filters.js'
import { findIdeas } from '#/services/ideas.js'
import { requireRole, roles } from '#/plugins/user-token.js'

const searchLimit = 100
const choices = Joi.array()
  .items(Joi.string().pattern(keyPattern))
  .single()
  .max(mostValues)

/**
 * "Find an idea": the published cards a search and the filters find (spec 005). A choice that is
 * not in use is ignored and counted, as an address shared long ago may hold one.
 */
export const ideas = [
  {
    method: 'GET',
    path: '/ideas',
    options: {
      pre: [requireRole(roles.reader)],
      validate: {
        query: Joi.object({
          q: Joi.string().allow('').max(searchLimit),
          ...Object.fromEntries(filterNames.map((filter) => [filter, choices]))
        })
      }
    },
    async handler(request) {
      const found = await findIdeas(request.db, request.query)
      if (!found) {
        throw Boom.notFound('No content version is active')
      }
      return found
    }
  }
]
