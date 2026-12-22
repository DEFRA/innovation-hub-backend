import Joi from 'joi'

import { accessibilityStatement } from './accessibility-statement.js'
import { area } from './area.js'
import {
  assessment,
  deliveryTeam,
  deliveryTeamFit,
  makeOrBreak
} from './assessment.js'
import { experiment } from './experiment.js'
import { nameOnly, pagePath } from './fields.js'
import {
  canvas,
  investment,
  pipelineCheck,
  pipelineInitiative,
  pipelineNote,
  priorityOutcome,
  scoredItem,
  setAside
} from './investment.js'
import { oldAddress } from './old-address.js'
import { originalExperiment } from './original-experiment.js'
import { pack } from './pack.js'
import { page } from './page.js'
import {
  inspirationLane,
  inspirationPerson,
  persona,
  visionOutcome
} from './people.js'
import { personStory } from './person-story.js'
import { priorityOutcomeMap } from './priority-outcome-map.js'
import { theme } from './theme.js'
import { transformationMission } from './transformation-mission.js'

/**
 * The kinds of content a package may hold. Each kind says whether its items have a page of their
 * own (`path`: required, optional or forbidden), the schema of its `data`, where the key follows
 * from the data, how to work it out (`key`), and where the path follows from the key, how to work
 * that out (`pathFor`).
 */
export const kinds = {
  page,
  oldAddress,
  originalExperiment,
  capability: nameOnly,
  horizon: nameOnly,
  tag: nameOnly,
  theme,
  transformationMission,
  priorityOutcomeMap,
  experiment,
  area,
  pack,
  portfolioCall: nameOnly,
  assessment,
  makeOrBreak,
  deliveryTeam,
  deliveryTeamFit,
  persona,
  inspirationPerson,
  inspirationLane,
  visionOutcome,
  personStory,
  investment,
  priorityOutcome,
  canvas,
  scoredItem,
  setAside,
  pipelineCheck,
  pipelineInitiative,
  pipelineNote,
  accessibilityStatement
}

export const kindNames = Object.keys(kinds)

const pathRules = {
  required: pagePath.required(),
  optional: pagePath,
  forbidden: Joi.forbidden()
}

const kindSwitch = (part) =>
  kindNames.map((name) => ({ is: name, then: part(kinds[name]) }))

/** An item: the envelope every kind shares, with the kind's own rules for `path` and `data`. */
export const item = Joi.object({
  kind: Joi.string()
    .valid(...kindNames)
    .required()
    .messages({ 'any.only': '{{#label}} must be a known kind of content' }),
  key: Joi.string()
    .pattern(/^[a-z0-9-]{1,100}$/)
    .required()
    .messages({
      'string.pattern.base':
        '{{#label}} must be 1 to 100 lower-case letters, digits and hyphens'
    }),
  path: Joi.when('kind', {
    switch: kindSwitch((kind) => pathRules[kind.path])
  }),
  order: Joi.number().integer().min(0),
  data: Joi.when('kind', {
    switch: kindSwitch((kind) => kind.data.required())
  })
})

/**
 * Checks one item against the envelope and its kind. Returns every problem found, each with the
 * field it is about, in plain words.
 */
export function validateItem(value) {
  const { error } = item.validate(value, { abortEarly: false })
  const problems = (error?.details ?? []).map(({ path, message }) => ({
    field: path.join('.'),
    message
  }))

  const kind = kinds[value?.kind]
  if (!error && kind?.key && kind.key(value.data) !== value.key) {
    problems.push({
      field: 'key',
      message: `"key" must be ${kind.key(value.data)} for this ${value.kind}`
    })
  }
  if (!error && kind?.check) {
    problems.push(...kind.check(value))
  }
  if (!error && kind?.pathFor && kind.pathFor(value.key) !== value.path) {
    problems.push({
      field: 'path',
      message: `"path" must be ${kind.pathFor(value.key)} for this ${value.kind}`
    })
  }

  return problems
}
