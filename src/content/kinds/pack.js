import Joi from 'joi'

import { blocks } from '../blocks.js'
import { text, token } from './fields.js'

/**
 * The pack as a whole: its landing copy, the areas its navigation lists, and the counts its
 * description gives. There is one, with the key `pack`.
 */
export const pack = {
  path: 'forbidden',
  data: Joi.object({
    counts: Joi.object({
      areas: Joi.number().integer().min(0).required(),
      originals: Joi.number().integer().min(0).required()
    }).required(),
    navigation: Joi.array()
      .items(Joi.object({ area: token.required(), label: text.required() }))
      .min(1)
      .required(),
    landing: Joi.object({
      title: text.required(),
      standfirst: text.required(),
      sections: Joi.array()
        .items(
          Joi.object({
            heading: text.required(),
            body: blocks.required(),
            // Where to start: an idea with no slug has no page yet
            starts: Joi.array().items(
              Joi.object({
                slug: token,
                title: text.required(),
                reason: text.required()
              })
            ),
            closing: text
          })
        )
        .min(1)
        .required(),
      note: text.required()
    }).required()
  }),
  key: () => 'pack'
}
