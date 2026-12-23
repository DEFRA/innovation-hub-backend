import Boom from '@hapi/boom'
import Joi from 'joi'
import { audit } from '@defra/cdp-auditing'

import {
  OrganisationRefused,
  addOrganisation,
  listOrganisations,
  nameLimit,
  personOrganisation,
  setPersonOrganisation,
  updateOrganisation
} from '#/services/organisations.js'
import { requireRole, roles } from '#/plugins/user-token.js'

const id = Joi.string().guid()
const name = Joi.string()
  .trim()
  .min(1)
  .max(nameLimit)
  .messages({
    'string.empty': 'Enter the organisation’s name',
    'string.max': `The organisation’s name must be ${nameLimit} characters or fewer`
  })

// A refusal the rules make answers with its own status and plain message
async function refusing(work) {
  try {
    return await work()
  } catch (error) {
    if (error instanceof OrganisationRefused) {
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
    ...details
  })
}

export const organisations = [
  {
    method: 'GET',
    path: '/organisations',
    options: {
      pre: [requireRole(roles.author, roles.editor, roles.admin)],
      validate: { query: Joi.object({ retired: Joi.boolean() }) }
    },
    // Admins may ask for the retired ones too, to bring one back
    handler: (request) =>
      listOrganisations(request.db, {
        includeRetired:
          request.query.retired === true &&
          request.pre.user.roles.includes(roles.admin)
      })
  },
  {
    method: 'POST',
    path: '/organisations',
    options: {
      pre: [requireRole(roles.admin)],
      validate: { payload: Joi.object({ name: name.required() }) }
    },
    async handler(request, h) {
      const organisation = await refusing(() =>
        addOrganisation(request.db, { name: request.payload.name })
      )
      auditChange(request, 'organisation-added', {
        organisationId: organisation.id
      })
      return h.response(organisation).code(201)
    }
  },
  {
    method: 'PUT',
    path: '/organisations/{id}',
    options: {
      pre: [requireRole(roles.admin)],
      validate: {
        params: Joi.object({ id: id.required() }),
        payload: Joi.object({ name, retired: Joi.boolean() }).or(
          'name',
          'retired'
        )
      }
    },
    async handler(request) {
      const organisation = await refusing(() =>
        updateOrganisation(request.db, request.params.id, request.payload)
      )
      if (!organisation) {
        throw Boom.notFound('There is no such organisation')
      }
      auditChange(request, 'organisation-changed', {
        organisationId: organisation.id,
        retired: organisation.retired
      })
      return organisation
    }
  },
  {
    method: 'GET',
    path: '/people/me/organisation',
    options: { pre: [requireRole(roles.author, roles.editor)] },
    async handler(request) {
      return {
        organisation: await personOrganisation(request.db, request.pre.user.oid)
      }
    }
  },
  {
    // A person chooses their organisation once; an admin changes it after that
    method: 'PUT',
    path: '/people/me/organisation',
    options: {
      pre: [requireRole(roles.author, roles.editor)],
      validate: { payload: Joi.object({ organisationId: id.required() }) }
    },
    async handler(request) {
      const organisation = await refusing(() =>
        setPersonOrganisation(
          request.db,
          request.pre.user.oid,
          request.payload.organisationId
        )
      )
      auditChange(request, 'person-organisation-set', {
        organisationId: organisation.id
      })
      return { organisation }
    }
  },
  {
    method: 'PUT',
    path: '/people/{oid}/organisation',
    options: {
      pre: [requireRole(roles.admin)],
      validate: {
        params: Joi.object({ oid: Joi.string().min(1).max(64).required() }),
        payload: Joi.object({ organisationId: id.required() })
      }
    },
    async handler(request) {
      const organisation = await refusing(() =>
        setPersonOrganisation(
          request.db,
          request.params.oid,
          request.payload.organisationId,
          { byAdmin: true }
        )
      )
      auditChange(request, 'person-organisation-set', {
        organisationId: organisation.id,
        personOid: request.params.oid
      })
      return { organisation }
    }
  }
]
