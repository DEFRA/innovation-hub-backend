import { createLogger } from './logging/logger.js'

const logger = createLogger()

/**
 * Logs why a request failed validation, then refuses it. Only the message is logged: the error
 * itself carries the values sent, such as an email address, which must not reach the logs.
 */
export function failAction(_request, _h, error) {
  logger.warn(error?.message)
  throw error
}
