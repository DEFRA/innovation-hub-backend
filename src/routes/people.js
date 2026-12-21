import Joi from 'joi'

import {
  findPeopleByEmail,
  recordSignIn,
  signInServices
} from '#/services/people.js'
import { requireRole, roles } from '#/plugins/user-token.js'

export const people = [
  {
    method: 'GET',
    path: '/people',
    options: {
      pre: [requireRole(roles.admin)],
      validate: {
        query: Joi.object({
          email: Joi.string().email().required()
        })
      }
    },
    handler(request) {
      return findPeopleByEmail(request.db, request.query.email)
    }
  },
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
