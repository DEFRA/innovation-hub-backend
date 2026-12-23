import Joi from 'joi'

import { blocks } from '../blocks.js'
import { ideaNumber, text, token } from './fields.js'

/**
 * The pack as a whole: its landing copy and voices, the areas its navigation lists, the counts its
 * description gives, and the ideas merged into others when it was curated, each by number. There
 * is one, with the key `pack`.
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
      note: text.required(),
      // The people whose questions the home page's signpost shows, by key, in order
      voices: Joi.array().items(token).min(1).required()
    }).required(),
    merged: Joi.array().items(
      Joi.object({
        idea: ideaNumber.required(),
        title: text.required(),
        into: ideaNumber.required(),
        why: text.required()
      })
    )
  }),
  key: () => 'pack'
}
