import Joi from 'joi'

import { text } from './fields.js'

const texts = Joi.array().items(text)

/**
 * The facts behind the accessibility statement page: who runs the site, how to get in touch,
 * how well it complies, how and when it was tested, what fails and when it will be fixed, and
 * what is not yet tested. The page's wording follows the GOV.UK model statement around them.
 * There is one, with the key `accessibility-statement`.
 */
export const accessibilityStatement = {
  path: 'forbidden',
  data: Joi.object({
    siteName: text.required(),
    siteUrl: text.required(),
    organisation: text.required(),
    // Plain text, as a draft statement may hold a placeholder until the address is confirmed
    contactEmail: text.required(),
    responseDays: text.required(),
    compliance: Joi.string().valid('full', 'partial').required(),
    preparedOn: text.required(),
    lastReviewedOn: text.required(),
    lastTestedOn: text.required(),
    testedBy: text.required(),
    testing: Joi.object({
      pagesTested: Joi.number().integer().min(0).required(),
      tools: texts.required(),
      manualChecks: texts.required()
    }).required(),
    nonCompliances: Joi.array()
      .items(
        Joi.object({
          issue: text.required(),
          criterion: text.required(),
          fixBy: text.required()
        })
      )
      .required(),
    notYetTested: texts.required()
  }),
  key: () => 'accessibility-statement'
}
