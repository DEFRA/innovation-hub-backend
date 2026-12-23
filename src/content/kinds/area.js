import Joi from 'joi'

import { blocks } from '../blocks.js'
import { colour, ideaNumber, looks, text } from './fields.js'

// How an area's page is laid out: experiments in tiers, one after another (sequencing); one
// capability asked different questions (hub); the stages of a loop (stages); groups of ideas
// (themes); or cards for inspiration (wild)
export const areaTemplates = ['sequencing', 'hub', 'stages', 'themes', 'wild']

/**
 * An area of the pack, with a page at /area/<key>. Its experiments name it as their area. An area
 * laid out as themes lists entries in groups; an entry with no idea number has no page yet.
 */
export const area = {
  path: 'required',
  data: Joi.object({
    number: text.required(),
    name: text.required(),
    template: Joi.string()
      .valid(...areaTemplates)
      .required(),
    colour: colour.required(),
    eyebrow: text.required(),
    standfirst: blocks.required(),
    groups: Joi.array()
      .items(
        Joi.object({
          name: text.required(),
          note: text.required(),
          entries: Joi.array()
            .items(
              Joi.object({
                idea: ideaNumber,
                title: text.required(),
                line: text.required(),
                status: Joi.object({
                  label: text.required(),
                  note: text.required()
                })
              })
            )
            .min(1)
            .required()
        })
      )
      .min(1),
    // The groups are shown without numbers, and without the list of them at the top
    groupsUnnumbered: Joi.boolean(),
    // Experiments from other areas also shown here, by idea number
    alsoShows: Joi.array().items(ideaNumber).min(1),
    // Steps in a loop, each led by one of the area's experiments
    loop: Joi.array()
      .items(
        Joi.object({
          mode: text.required(),
          question: text.required(),
          idea: ideaNumber.required()
        })
      )
      .min(1),
    looks
  }),
  pathFor: (key) => `/area/${key}`
}
