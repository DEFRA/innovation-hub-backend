import Joi from 'joi'

import { blocks } from '../blocks.js'
import { fieldName, mediaPath } from './fields.js'
import { shapeProblems } from './page-shapes.js'

/**
 * The copy of a page, or of a part of the layout or a diagram, that is not built from another
 * kind of content. Each piece is named, so a template asks for it by name:
 *
 * - `text`: plain strings, or lists of them, such as a heading, a button or a diagram's labels
 * - `prose`: formatted copy, as blocks
 * - `media`: images and other files, by their path in the package
 *
 * Each page key has a shape: the names its template needs (page-shapes.js).
 */
export const page = {
  path: 'optional',
  check: shapeProblems,
  data: Joi.object({
    text: Joi.object().pattern(
      fieldName,
      Joi.alternatives().try(
        Joi.string().min(1),
        Joi.array().items(Joi.string().min(1)).min(1)
      )
    ),
    prose: Joi.object().pattern(fieldName, blocks),
    media: Joi.object().pattern(fieldName, mediaPath)
  }).or('text', 'prose', 'media')
}
