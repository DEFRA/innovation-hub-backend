import Joi from 'joi'

import { blocks } from '../blocks.js'
import { illustration, ideaNumber, text, token } from './fields.js'

const texts = Joi.array().items(text)

/**
 * One of the original experiments, before they were curated into areas. Its key is its original
 * slug. The curated pages show its example, and the assessment pages list it by number and title.
 * Its example in each domain, its mission and its value are kept with it.
 */
export const originalExperiment = {
  path: 'forbidden',
  data: Joi.object({
    id: ideaNumber.required(),
    title: text.required(),
    whatIf: text,
    proposition: text.required(),
    primaryTags: texts.required(),
    capabilities: texts.required(),
    horizon: text.required(),
    evidenceStatus: text.required(),
    reach: token,
    evidenceLead: token,
    domainExpressions: Joi.object({
      defaultDomain: token.required(),
      expressions: Joi.object()
        .pattern(
          token,
          Joi.object({
            evidenceState: token.required(),
            example: blocks.required(),
            domainValue: text
          })
        )
        .required()
    }),
    strategy: Joi.object({
      primaryMission: text.required(),
      secondaryMission: text,
      rationale: text.required()
    }),
    value: Joi.object({
      lenses: texts.required(),
      valueChain: texts.required()
    }),
    problemToAddress: text.required(),
    evidenceTellsUs: text.required(),
    idea: text.required(),
    hypothesis: text.required(),
    howItCouldWork: text.required(),
    example: blocks.required(),
    aiRole: text.required(),
    potentialValue: texts.required(),
    smallestMeaningfulExperiment: text.required(),
    stillNeedToLearn: texts.required(),
    anticipateFocus: text,
    illustration: illustration.required(),
    cardVariant: token.required(),
    cardColour: token.required(),
    exportVisibility: Joi.object({
      internal: Joi.boolean(),
      shareable: Joi.boolean()
    }),
    relatedExperimentIds: Joi.array().items(ideaNumber)
  })
}
