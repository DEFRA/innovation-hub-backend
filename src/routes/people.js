import Joi from 'joi'
import { audit } from '@defra/cdp-auditing'

import {
  findPeopleByEmail,
  recordSignIn,
  signInServices
} from '#/services/people.js'
import { requireRole, roles } from '#/plugins/user-token.js'

export const people = [
  {
    // A search, so the email is sent in the body, never the URL, which request logs record.
    // An admin's search is audited, with the email; the application logs never hold it.
    method: 'POST',
    path: '/people/search',
    options: {
      pre: [requireRole(roles.admin)],
      validate: {
        payload: Joi.object({
          email: Joi.string().email().required()
        })
      }
    },
    async handler(request) {
      const { email } = request.payload
      const found = await findPeopleByEmail(request.db, email)

      audit({
        event: 'person-search',
        service: 'backend',
        oid: request.pre.user.oid,
        searchedEmail: email.toLowerCase(),
        found: found.length
      })

      return found
    }
  },
  {
    method: 'POST',
    path: '/people/sign-ins',
    options: {
      // Anyone the Hub or the admin service lets in: authors and editors may hold no other role
      pre: [requireRole(roles.reader, roles.admin, roles.author, roles.editor)],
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
