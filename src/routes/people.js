import Joi from 'joi'

import { recordSignIn, signInServices } from '#/services/people.js'
import { requireRole, roles } from '#/plugins/user-token.js'

export const people = [
  {
    method: 'POST',
    path: '/people/sign-ins',
    options: {
      pre: [requireRole(roles.reader, roles.admin)],
      validate: {
        payload: Joi.object({
          service: Joi.string()
            .valid(...signInServices)
            .required()
        })
      }
    },
    async handler(request, h) {
      const { oid, name, email } = request.pre.user

      await recordSignIn(request.db, {
        oid,
        name,
        email,
        service: request.payload.service
      })

      return h.response().code(204)
    }
  }
]
