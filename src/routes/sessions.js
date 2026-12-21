import Boom from '@hapi/boom'
import Joi from 'joi'
import { audit } from '@defra/cdp-auditing'

import {
  getRevocation,
  revokeSessions
} from '#/services/session-revocations.js'
import { requireRole, roles } from '#/plugins/user-token.js'

// Entra object IDs are GUIDs
const oid = Joi.string().guid().required()

export const sessions = [
  {
    method: 'POST',
    path: '/sessions/revocations',
    options: {
      pre: [requireRole(roles.admin)],
      validate: { payload: Joi.object({ oid }) }
    },
    async handler(request, h) {
      const admin = request.pre.user
      const person = request.payload.oid
      const revoked = await revokeSessions(request.db, {
        oid: person,
        revokedBy: admin.oid
      })

      if (!revoked) {
        throw Boom.notFound('No one with that object ID has signed in')
      }

      audit({
        event: 'session-revoked',
        service: 'backend',
        oid: admin.oid,
        personOid: person
      })

      return h.response().code(204)
    }
  },
  {
    // The frontend and the admin service call this on each request, with the service token
    // only, and cache the answer for up to 60 seconds
    method: 'GET',
    path: '/sessions/revocations/{oid}',
    options: {
      validate: { params: Joi.object({ oid }) }
    },
    async handler(request) {
      const revocation = await getRevocation(request.db, request.params.oid)

      if (!revocation) {
        throw Boom.notFound('Never revoked')
      }

      return revocation
    }
  }
]
