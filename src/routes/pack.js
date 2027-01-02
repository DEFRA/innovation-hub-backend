import Boom from '@hapi/boom'
import Joi from 'joi'
import { audit } from '@defra/cdp-auditing'

import { getMediaStore } from '#/common/helpers/media-store.js'
import { UploaderError, getUploader } from '#/common/helpers/uploader.js'
import { entryKindNames } from '#/content/entry-kinds.js'
import { mediaPath, pagePath } from '#/content/kinds/fields.js'
import { requireRole, roles } from '#/plugins/user-token.js'
import { viewParts } from '#/routes/content.js'
import {
  params as cardParams,
  revision as cardRevision
} from '#/routes/playcards.js'
import { findActiveMediaFile } from '#/services/content-items.js'
import {
  EditingRefused,
  editingState,
  switchEditingOn
} from '#/services/editing-switch.js'
import { packCopy } from '#/services/pack-copy.js'
import {
  EntryRefused,
  checkDraft,
  discardDraft,
  draftView,
  entryChange,
  entryHistory,
  getEntry,
  keepDraft,
  listEntries,
  moveEntry,
  publishDraft,
  removeEntry,
  restoreEntry,
  saveDraft,
  startEntry
} from '#/services/pack-entries.js'
import {
  findUploadedFile,
  readUpload,
  startUpload
} from '#/services/pack-files.js'
import { PlaycardRefused, getParts, saveParts } from '#/services/playcards.js'

/**
 * Editing the rest of the pack (spec 006, contracts/backend-api.md), for editors through the admin
 * service; and the switch and the full copy, for admins.
 */
const editors = requireRole(roles.editor)
const admins = requireRole(roles.admin)

const kind = Joi.string()
  .valid(...entryKindNames)
  .required()
const key = Joi.string()
  .pattern(/^[a-z0-9-]{1,100}$/)
  .required()
const entryParams = Joi.object({ kind, key })
const changeParams = Joi.object({
  kind,
  key,
  id: Joi.string().guid().required()
})
const revision = Joi.number().integer().min(0).required()
const fieldPath = Joi.string()
  .pattern(/^[A-Za-z0-9_.[\]-]{1,200}$/)
  .required()
const written = {
  values: Joi.object().pattern(Joi.string().max(250), Joi.string().allow('')),
  action: Joi.object({
    type: Joi.string().valid('add', 'remove', 'up', 'down', 'clear').required(),
    path: fieldPath
  })
}
// An entry of page text with everything in it is far under this
const maxForm = 2 * 1000 * 1000

/** Does the work, a refusal answering with its plain message, and any problems with it. */
async function refusing(work) {
  try {
    return await work()
  } catch (error) {
    if (error instanceof UploaderError) {
      throw Boom.badGateway('The uploader could not be reached', error)
    }
    if (
      !(error instanceof EntryRefused) &&
      !(error instanceof PlaycardRefused)
    ) {
      throw error
    }
    const refused = new Boom.Boom(error.message, {
      statusCode: error.statusCode
    })
    const { problems, stale, usedBy } = error
    Object.assign(refused.output.payload, {
      ...(problems && { problems }),
      ...(stale && { stale }),
      ...(usedBy && { usedBy })
    })
    throw refused
  }
}

const publishing = (request) => ({
  locker: request.locker,
  logger: request.logger,
  mediaStore: getMediaStore()
})

/** One route on an entry, for an editor. */
const onEntry = (method, path, validate, work, options = {}) => ({
  method,
  path: `/pack/entries/{kind}/{key}${path}`,
  options: {
    pre: [editors],
    ...options,
    validate: { params: entryParams, ...validate }
  },
  handler: (request, h) => refusing(() => work(request, h))
})

const payload = (keys) => ({ payload: Joi.object(keys).required() })

const entries = [
  {
    method: 'GET',
    path: '/pack/entries',
    options: {
      pre: [editors],
      validate: {
        query: Joi.object({
          q: Joi.string().trim().max(200).allow(''),
          kind: kind.optional()
        })
      }
    },
    handler: (request) => refusing(() => listEntries(request.db, request.query))
  },
  {
    method: 'POST',
    path: '/pack/entries',
    options: {
      pre: [editors],
      validate: payload({
        kind,
        name: Joi.string().trim().max(200).required()
      })
    },
    async handler(request, h) {
      const started = await refusing(() =>
        startEntry(request.db, request.pre.user, request.payload)
      )
      return h.response(started).code(201)
    }
  },
  onEntry('GET', '', {}, ({ db, params }) => getEntry(db, params)),
  onEntry(
    'PUT',
    '/draft',
    payload({
      revision,
      seen: Joi.string().hex().length(32).required(),
      ...written,
      values: written.values.required()
    }),
    (request) =>
      saveDraft(request.db, request.pre.user, request.params, request.payload),
    { payload: { maxBytes: maxForm } }
  ),
  onEntry(
    'DELETE',
    '/draft',
    { query: Joi.object({ revision }) },
    async (request, h) => {
      await discardDraft(request.db, request.params, request.query)
      return h.response().code(204)
    }
  ),
  onEntry('POST', '/draft/keep', payload({ revision }), (request) =>
    keepDraft(request.db, request.pre.user, request.params, request.payload)
  ),
  onEntry('GET', '/draft/check', {}, ({ db, params }) =>
    checkDraft(db, params)
  ),
  onEntry(
    'GET',
    '/draft/view',
    {
      query: Joi.object({ path: Joi.string().max(200), ...viewParts }).or(
        'path',
        'item',
        'kind'
      )
    },
    async ({ db, params, query }) => {
      const { path, item = [], kind: kinds = [] } = query
      const missing = () =>
        Boom.notFound('Neither a current nor an old address')
      if (path !== undefined && pagePath.validate(path).error) throw missing()
      const view = await draftView(db, params, { path, named: item, kinds })
      if (!view) throw Boom.notFound('No content version is active')
      if (view.notFound) throw missing()
      return view
    }
  ),
  onEntry(
    'POST',
    '/publish',
    payload({ revision, noSpeech: Joi.boolean() }),
    async (request, h) => {
      await publishDraft(
        request.db,
        request.pre.user,
        request.params,
        request.payload,
        publishing(request)
      )
      return h.response().code(204)
    }
  ),
  onEntry('POST', '/remove', {}, async (request, h) => {
    await removeEntry(
      request.db,
      request.pre.user,
      request.params,
      publishing(request)
    )
    return h.response().code(204)
  }),
  onEntry(
    'POST',
    '/move',
    payload({ direction: Joi.string().valid('up', 'down').required() }),
    async (request, h) => {
      await moveEntry(
        request.db,
        request.pre.user,
        request.params,
        request.payload,
        publishing(request)
      )
      return h.response().code(204)
    }
  ),
  onEntry('GET', '/history', {}, ({ db, params }) => entryHistory(db, params)),
  onEntry('GET', '/history/{id}', { params: changeParams }, ({ db, params }) =>
    entryChange(db, params, params.id)
  ),
  onEntry(
    'POST',
    '/history/{id}/restore',
    {
      params: changeParams,
      ...payload({ state: Joi.string().valid('before', 'after').required() })
    },
    (request) =>
      restoreEntry(
        request.db,
        request.pre.user,
        { kind: request.params.kind, key: request.params.key },
        request.params.id,
        request.payload
      )
  )
]

const files = [
  {
    method: 'POST',
    path: '/pack/uploads',
    options: {
      pre: [editors],
      validate: payload({
        // A card's other parts take files too, by the card's ID
        kind: Joi.string()
          .valid('experiment', ...entryKindNames)
          .required(),
        key,
        target: Joi.object({
          path: fieldPath,
          index: Joi.number().integer().min(0).max(100),
          part: Joi.string().valid('media', 'poster', 'captions')
        })
          .and('index', 'part')
          .required()
      })
    },
    async handler(request, h) {
      const { kind: ofKind, key: ofKey, target } = request.payload
      const started = await refusing(() =>
        startUpload(
          request.db,
          request.pre.user,
          { entry: { kind: ofKind, key: ofKey }, target },
          { uploader: getUploader() }
        )
      )
      return h.response(started).code(201)
    }
  },
  {
    method: 'GET',
    path: '/pack/uploads/{id}',
    options: {
      pre: [editors],
      validate: { params: Joi.object({ id: Joi.string().guid().required() }) }
    },
    handler: (request) =>
      refusing(() =>
        readUpload(request.db, request.pre.user, request.params.id, {
          uploader: getUploader(),
          mediaStore: getMediaStore(),
          logger: request.logger
        })
      )
  },
  {
    method: 'GET',
    path: '/pack/files/{path*}',
    options: { pre: [editors] },
    async handler(request, h) {
      const path = request.params.path ?? ''
      const found =
        !mediaPath.validate(path).error &&
        ((await findUploadedFile(request.db, path)) ??
          (await findActiveMediaFile(request.db, path)))
      if (!found) throw Boom.notFound('No such file')
      return h
        .response(await getMediaStore().readMediaFile(found.key))
        .type(found.contentType)
        .header('cache-control', 'private, max-age=300')
    }
  }
]

const cardParts = [
  {
    method: 'GET',
    path: '/playcards/{id}/parts',
    options: { pre: [editors], validate: { params: cardParams } },
    handler: (request) =>
      refusing(() => getParts(request.db, request.pre.user, request.params.id))
  },
  {
    method: 'PUT',
    path: '/playcards/{id}/parts',
    options: {
      pre: [editors],
      payload: { maxBytes: maxForm },
      validate: {
        params: cardParams,
        ...payload({
          revision: cardRevision,
          ...written,
          values: written.values.required()
        })
      }
    },
    handler: (request) =>
      refusing(() =>
        saveParts(
          request.db,
          request.pre.user,
          request.params.id,
          request.payload,
          { logger: request.logger }
        )
      )
  }
]

const ownership = [
  {
    method: 'GET',
    path: '/content/editing',
    options: { pre: [requireRole(roles.admin, roles.editor)] },
    handler: (request) => editingState(request.db)
  },
  {
    method: 'POST',
    path: '/content/editing',
    options: { pre: [admins] },
    async handler(request) {
      try {
        return await switchEditingOn(request.db, {
          locker: request.locker,
          logger: request.logger,
          oid: request.pre.user.oid
        })
      } catch (error) {
        if (!(error instanceof EditingRefused)) throw error
        throw Boom.conflict(error.message)
      }
    }
  },
  {
    method: 'GET',
    path: '/content/copy',
    options: { pre: [admins] },
    async handler(request, h) {
      const { stream, fileName, counts } = await refusing(() =>
        packCopy(request.db, { mediaStore: getMediaStore() })
      )
      audit({
        event: 'pack-copy-downloaded',
        service: 'backend',
        oid: request.pre.user.oid,
        counts
      })
      return h
        .response(stream)
        .type('application/zip')
        .header('content-disposition', `attachment; filename="${fileName}"`)
        .header('cache-control', 'no-store')
    }
  }
]

export const pack = [...entries, ...files, ...cardParts, ...ownership]
