import Joi from 'joi'

import { colour, ideaNumber, text, token } from './fields.js'

const texts = Joi.array().items(text)
const date = Joi.string()
  .pattern(/^\d{4}-\d{2}-\d{2}$/)
  .messages({
    'string.pattern.base': '{{#label}} must be a date such as 2026-12-31'
  })
const ideas = Joi.array().items(ideaNumber).min(1)

/**
 * The investment page's own copy and method: its status, chapters, criteria and their scales,
 * screening checks, the reasons an idea is set aside, the quadrants, the recommendations (each
 * naming scored items by key) and the notes between. There is one, with the key `investment`.
 */
export const investment = {
  path: 'forbidden',
  data: Joi.object({
    status: Joi.object({
      workshopDate: date.required(),
      workshopLabel: text.required(),
      teamShapeMeeting: text.required(),
      lastUpdated: date.required()
    }).required(),
    chapters: Joi.array()
      .items(
        Joi.object({
          id: token.required(),
          number: text.required(),
          title: text.required(),
          short: text.required(),
          takeaway: text
        })
      )
      .min(1)
      .required(),
    whatIsAnIip: texts.min(1).required(),
    socialValueNote: text.required(),
    modernisationDrivers: texts.min(1).required(),
    criteria: Joi.array()
      .items(
        Joi.object({
          key: token.required(),
          letter: text.required(),
          name: text.required(),
          axis: text.required(),
          question: text.required(),
          scale: Joi.array()
            .items(
              Joi.object({
                score: Joi.number().integer().required(),
                text: text.required()
              })
            )
            .min(1)
            .required(),
          lookFor: text.required()
        })
      )
      .min(1)
      .required(),
    criteriaAgreement: text.required(),
    screeningChecks: Joi.array()
      .items(
        Joi.object({
          question: text.required(),
          detail: text.required(),
          setAsideIf: text.required(),
          then: text.required()
        })
      )
      .min(1)
      .required(),
    consolidateStep: text.required(),
    setAsideReasons: Joi.array()
      .items(
        Joi.object({
          key: token.required(),
          name: text.required(),
          explainer: text.required()
        })
      )
      .min(1)
      .required(),
    quadrants: Joi.object()
      .pattern(
        token,
        Joi.object({
          name: text.required(),
          position: text.required(),
          action: text.required()
        })
      )
      .min(1)
      .required(),
    scoringNotes: texts.min(1).required(),
    recommendations: Joi.array()
      .items(
        Joi.object({
          key: token.required(),
          name: text.required(),
          summary: text.required(),
          items: Joi.array()
            .items(
              Joi.object({ scored: token.required(), why: text.required() })
            )
            .min(1)
            .required()
        })
      )
      .min(1)
      .required(),
    farmingCheck: text.required()
  }),
  key: () => 'investment'
}

/** A priority outcome ideas contribute to, in order. */
export const priorityOutcome = {
  path: 'forbidden',
  data: Joi.object({ name: text.required(), text: text.required() })
}

/** An opportunity canvas, in order: the ideas it brings together, by number, and what it is. */
export const canvas = {
  path: 'forbidden',
  data: Joi.object({
    name: text.required(),
    ideas: ideas.required(),
    combinedBecause: text,
    value: text.required(),
    idea: text.required(),
    scope: text.required(),
    constraints: text.required(),
    // Its wording is new for this page, not yet agreed
    draft: Joi.boolean(),
    sessionNotes: texts.min(1),
    colour: colour.required()
  })
}

/**
 * A canvas as the workshop scored it, in order: its canvas by key, its scores on each criterion,
 * where the group placed it if they moved it, and the team it would take.
 */
export const scoredItem = {
  path: 'forbidden',
  data: Joi.object({
    canvas: token.required(),
    label: text.required(),
    version: text,
    ideas,
    rowNote: text,
    scores: Joi.object()
      // A score may fall between two points, such as 2.5
      .pattern(token, Joi.number().min(1).max(3))
      .min(1)
      .required(),
    marker: text,
    placedBy: Joi.object({
      quadrant: token.required(),
      reason: text.required()
    }),
    team: Joi.object({
      people: text.required(),
      roles: texts.min(1).required(),
      defra: text.required()
    })
  })
}

/** Why one idea was set aside, by the reason's key. Its key is the idea's number. */
export const setAside = {
  path: 'forbidden',
  data: Joi.object({ reason: token.required(), note: text.required() })
}

/**
 * The pipeline check's own copy: what each rating and relation means, keyed as notes use them,
 * and the sources checked. There is one, with the key `pipeline-check`.
 */
export const pipelineCheck = {
  path: 'forbidden',
  data: Joi.object({
    ratings: Joi.object()
      .pattern(
        token,
        Joi.object({ label: text.required(), hint: text.required() })
      )
      .min(1)
      .required(),
    relations: Joi.object().pattern(token, text).min(1).required(),
    sources: Joi.object({
      checkedOn: date.required(),
      sources: texts.min(1).required(),
      caveat: text.required()
    }).required()
  }),
  key: () => 'pipeline-check'
}

/** A piece of work already in Defra's pipeline. */
export const pipelineInitiative = {
  path: 'forbidden',
  data: Joi.object({
    title: text.required(),
    stage: text.required(),
    detail: text.required()
  })
}

/**
 * How one idea sits with the work already in the pipeline: its rating, and the initiatives it
 * relates to, by key. Its key is the idea's number.
 */
export const pipelineNote = {
  path: 'forbidden',
  data: Joi.object({
    rating: token.required(),
    summary: text.required(),
    work: Joi.array()
      .items(
        Joi.object({
          initiative: token.required(),
          relation: token.required()
        })
      )
      .required(),
    next: text.required()
  })
}
