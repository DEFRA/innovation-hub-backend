import Boom from '@hapi/boom'
import Joi from 'joi'

import { getMediaStore } from '#/common/helpers/media-store.js'
import { getUploader } from '#/common/helpers/uploader.js'
import { limits } from '#/content/package.js'
import { requireRole, roles } from '#/plugins/user-token.js'
import {
  ImportRefused,
  createImport,
  failImport,
  findImport,
  findOpenImport,
  listImports,
  markImportReady,
  mustTakeImports,
  startImport
} from '#/services/content-imports.js'

/**
 * Imports of content packages, for admins through the admin service. An import starts with an
 * upload through CDP's uploader; reading the import follows the virus scan; once the file is clean
 * an admin starts the import, which runs on after the answer.
 */

const importId = Joi.object({ importId: Joi.string().guid().required() })
const maxFileNameLength = 255

export const contentImports = [
  {
    method: 'POST',
    path: '/content/imports',
    options: { pre: [requireRole(roles.admin)] },
    async handler(request, h) {
      try {
        await mustTakeImports(request.db)
      } catch (error) {
        throw refusal(error)
      }
      if (await findOpenImport(request.db)) {
        throw Boom.conflict('Another import is open')
      }

      const { uploadId, uploadUrl } = await askUploader(() =>
        getUploader().initiate()
      )

      try {
        await createImport(request.db, {
          locker: request.locker,
          logger: request.logger,
          id: uploadId,
          startedBy: request.pre.user.oid
        })
      } catch (error) {
        throw refusal(error)
      }

      return h
        .response({
          importId: uploadId,
          uploadUrl,
          maxFileSize: limits.packageSize
        })
        .code(201)
    }
  },
  {
    method: 'GET',
    path: '/content/imports',
    options: { pre: [requireRole(roles.admin)] },
    handler: (request) => listImports(request.db, { logger: request.logger })
  },
  {
    // Reading an import waiting for its scan asks the uploader and records the answer. It never
    // starts the import: an admin does that.
    method: 'GET',
    path: '/content/imports/{importId}',
    options: {
      pre: [requireRole(roles.admin)],
      validate: { params: importId }
    },
    async handler(request) {
      const { db, logger } = request
      const id = request.params.importId

      const found = await findImport(db, id)
      if (!found) {
        throw Boom.notFound('No such import')
      }
      if (found.status !== 'waiting-for-scan') {
        return found
      }

      const { uploadStatus, file } = await askUploader(() =>
        getUploader().getStatus(id)
      )
      if (uploadStatus !== 'ready') {
        return found
      }

      const fileName = file?.filename?.slice(0, maxFileNameLength)
      const problem = scanProblem(file)
      if (problem) {
        await failImport(db, id, { errors: [problem], fileName, logger })
      } else {
        await markImportReady(db, id, { s3Key: file.s3Key, fileName, logger })
      }
      return findImport(db, id)
    }
  },
  {
    method: 'POST',
    path: '/content/imports/{importId}/start',
    options: {
      pre: [requireRole(roles.admin)],
      validate: { params: importId }
    },
    async handler(request, h) {
      const { db, server } = request
      const id = request.params.importId

      if (!(await findImport(db, id))) {
        throw Boom.notFound('No such import')
      }

      let finished
      try {
        ;({ finished } = await startImport(db, {
          locker: request.locker,
          mediaStore: getMediaStore(),
          logger: server.logger,
          id
        }))
      } catch (error) {
        throw refusal(error)
      }

      // The run goes on after the answer. Its outcome is recorded on the import, and a failure is
      // already logged by the runner.
      finished.catch(() => {})

      return h.response().code(202)
    }
  }
]

/** Why a scanned upload cannot be imported, if it cannot. */
function scanProblem(file) {
  if (!file) {
    return {
      code: 'FILE_MISSING',
      where: 'package',
      message: 'No file was uploaded. Choose a content package and upload it'
    }
  }
  if (file.fileStatus !== 'complete' || file.hasError) {
    return {
      code: file.errorCode ?? 'FILE_REJECTED',
      where: 'package',
      message: file.errorMessage ?? 'The file could not be uploaded'
    }
  }
  if (!file.s3Key?.startsWith('imports/')) {
    return {
      code: 'FILE_MISPLACED',
      where: 'package',
      message: 'The file was not put where imports are read from'
    }
  }
  return null
}

async function askUploader(call) {
  try {
    return await call()
  } catch (error) {
    throw Boom.badGateway('The uploader could not be reached', error)
  }
}

function refusal(error) {
  return error instanceof ImportRefused ? Boom.conflict(error.message) : error
}
