import Joi from 'joi'

import { ideaNumber, mediaPath, pagePath, text, token } from './fields.js'

/**
 * A persona, and the ideas that answer or help with their question, each by number, with whether
 * the pack or analysis made the match.
 */
export const persona = {
  path: 'forbidden',
  data: Joi.object({
    name: text.required(),
    descriptor: text.required(),
    group: text.required(),
    question: text.required(),
    image: mediaPath.required(),
    matches: Joi.array()
      .items(
        Joi.object({
          idea: ideaNumber.required(),
          fit: Joi.string().valid('answers', 'helps').required(),
          basis: Joi.string().valid('pack', 'analysis').required(),
          note: text.required()
        })
      )
      .required()
  })
}

/** A person who inspired ideas in the pack, with a link to their story if they have one. */
export const inspirationPerson = {
  path: 'forbidden',
  data: Joi.object({
    name: text.required(),
    role: text.required(),
    portrait: mediaPath.required(),
    question: text,
    link: pagePath
  })
}

/**
 * A lane of the inspiration page: an area (by key), the people who inspired its ideas or are tied
 * to them (by key), and the ideas, by number. Its key is its area's.
 *
 * `map` places the area on the page's connection map: its box's left edge and width, in the map's
 * units, and its name in lines. A person marked `below` is drawn under the area rather than with
 * the people across the top.
 */
export const inspirationLane = {
  path: 'forbidden',
  data: Joi.object({
    area: token.required(),
    title: text,
    theme: text.required(),
    spark: text.required(),
    people: Joi.array()
      .items(
        Joi.object({
          person: token.required(),
          link: Joi.string().valid('inspired', 'tied').required(),
          below: Joi.boolean()
        })
      )
      .min(1)
      .required(),
    ideas: Joi.array().items(ideaNumber).required(),
    branchFrom: token,
    map: Joi.object({
      x: Joi.number().min(0).required(),
      width: Joi.number().positive().required(),
      lines: Joi.array().items(text).min(1).required()
    }).required()
  })
}

/** An outcome the vision promises, and the people (by key) it is for. */
export const visionOutcome = {
  path: 'forbidden',
  data: Joi.object({
    outcome: text.required(),
    people: Joi.array().items(token).min(1).required()
  })
}
