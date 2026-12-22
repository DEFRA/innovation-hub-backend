import Joi from 'joi'

import { text } from './fields.js'

/**
 * The priority outcomes one idea contributes to, by name. Its key is the idea's number.
 */
export const priorityOutcomeMap = {
  path: 'forbidden',
  data: Joi.object({
    outcomes: Joi.array().items(text).min(1).required()
  })
}
