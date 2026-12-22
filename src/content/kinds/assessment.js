import Joi from 'joi'

import { text, token } from './fields.js'

const score = Joi.number().integer().min(1).max(5).required()

/**
 * How one idea was assessed: a score out of 5 on each signal, the portfolio call made (by its
 * key), and the shape, length and team size of its first test. Its key is the idea's number.
 */
export const assessment = {
  path: 'forbidden',
  data: Joi.object({
    prize: score,
    problem: score,
    mechanism: score,
    learnability: score,
    leverage: score,
    call: token.required(),
    shape: text.required(),
    duration: text.required(),
    fte: Joi.number().positive().required()
  })
}

/** The question that decides whether an idea is worth going on with. Its key is the idea's number. */
export const makeOrBreak = {
  path: 'forbidden',
  data: Joi.object({
    question: text.required(),
    why: text.required(),
    stopIf: text.required()
  })
}

/** A kind of delivery team, in order. */
export const deliveryTeam = {
  path: 'forbidden',
  data: Joi.object({
    name: text.required(),
    shortName: text.required(),
    title: text.required(),
    composition: text.required(),
    mission: text.required(),
    bestWhen: text.required(),
    boundary: text.required()
  })
}

/**
 * The delivery team best placed to take one idea on, by its key, and any others it could sit
 * with. Its key is the idea's number.
 */
export const deliveryTeamFit = {
  path: 'forbidden',
  data: Joi.object({
    lead: token.required(),
    alsoFits: Joi.array().items(token).min(1),
    rationale: text.required()
  })
}
