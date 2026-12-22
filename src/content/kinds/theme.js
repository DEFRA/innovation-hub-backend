import Joi from 'joi'

import { ideaNumber, text } from './fields.js'

/** A theme the assessment groups ideas by, with the numbers of the ideas in it, in order. */
export const theme = {
  path: 'forbidden',
  data: Joi.object({
    title: text.required(),
    summary: text.required(),
    ideas: Joi.array().items(ideaNumber).min(1).required()
  })
}
