import Joi from 'joi'

import { blocks } from '../blocks.js'
import { ideaNumber, mediaPath, text, token } from './fields.js'

const texts = Joi.array().items(text)

// How an experiment sits in its area, which decides how its area page and its own page show it
export const experimentRoles = [
  'core',
  'next-phase',
  'unlocked',
  'flavour',
  'stage',
  'wildcard',
  'basic'
]

const video = mediaPath
  .pattern(/\.mp4$/)
  .messages({ 'string.pattern.base': '{{#label}} must be an MP4 video' })

/**
 * An experiment with a page of its own, at /experiment/<key>: one of the curated pack's, or one of
 * the basics, which today's site adapts from the original experiments. Its `id` is its idea number;
 * `area` is the key of the area it belongs to, and `order` its place there.
 */
export const experiment = {
  path: 'required',
  data: Joi.object({
    id: ideaNumber.required(),
    area: token.required(),
    title: text.required(),
    role: Joi.string()
      .valid(...experimentRoles)
      .required(),
    roleNote: text.required(),
    problem: blocks.required(),
    theIdea: blocks.required(),
    // Without a scene of its own, an experiment's page shows its original experiment's example
    example: Joi.object({
      scene: blocks,
      illustration: token.required(),
      video,
      variants: Joi.array()
        .items(
          Joi.object({
            id: ideaNumber.required(),
            label: text.required(),
            scene: blocks.required(),
            illustration: token.required(),
            linksTo: ideaNumber
          })
        )
        .min(1)
    }).required(),
    smallestExperiment: Joi.object({
      first: text.required(),
      detail: blocks
    }).required(),
    value: Joi.object({
      where: text,
      whereNote: text.required(),
      who: text.required(),
      what: text.required(),
      howMuch: text.required(),
      stats: Joi.array()
        .items(Joi.object({ figure: text.required(), label: text.required() }))
        .required(),
      points: texts
    }).required(),
    connectedIdeas: Joi.object({
      // An idea with no number is named in the pack but has no page yet
      inPack: Joi.array()
        .items(Joi.object({ idea: ideaNumber, title: text.required() }))
        .required(),
      defraWork: texts.required(),
      note: text
    }).required(),
    examples: Joi.array().items(
      Joi.object({
        id: ideaNumber.required(),
        title: text.required(),
        line: text.required(),
        reachFor: text.required(),
        limit: text.required(),
        illustration: token.required()
      })
    ),
    examplesNote: text,
    meta: Joi.object({
      size: text,
      standalone: Joi.boolean().required(),
      standaloneNote: text.required()
    }).required(),
    explore: Joi.object({
      hypothesis: blocks,
      howItCouldWork: blocks,
      aiRole: blocks,
      stillToLearn: blocks,
      caution: blocks
    }).required(),
    evidence: Joi.object({
      who: text.required(),
      quotes: Joi.array()
        .items(Joi.object({ text: text.required(), role: text }))
        .required(),
      narrative: blocks,
      gap: text,
      findings: Joi.array()
        .items(
          Joi.object({
            title: text.required(),
            body: blocks,
            items: Joi.array()
              .items(
                Joi.object({
                  figure: text,
                  text: text.required(),
                  source: text.required()
                })
              )
              .min(1)
              .required()
          })
        )
        .min(1)
    }).required(),
    // An image shown with the idea, such as a poster
    figure: Joi.object({
      media: mediaPath.required(),
      alt: text.required(),
      caption: text,
      width: Joi.number().integer().min(1).required(),
      height: Joi.number().integer().min(1).required()
    }),
    // Common questions, grouped by topic
    questions: Joi.object({
      title: text.required(),
      intro: text.required(),
      groups: Joi.array()
        .items(
          Joi.object({
            title: text.required(),
            questions: texts.min(1).required()
          })
        )
        .min(1)
        .required()
    })
  }),
  pathFor: (key) => `/experiment/${key}`
}
