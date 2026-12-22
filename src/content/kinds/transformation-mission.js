import Joi from 'joi'

import { text } from './fields.js'

/**
 * A transformation mission, such as M1, that ideas are placed against. Its key is its code in
 * lower case.
 */
export const transformationMission = {
  path: 'forbidden',
  data: Joi.object({
    code: text.required(),
    name: text.required(),
    prompt: text.required()
  }),
  key: (data) => data.code.toLowerCase()
}
