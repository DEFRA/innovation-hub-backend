import Joi from 'joi'

import { pagePath } from './fields.js'

/**
 * A retired address and the current address it leads to. Its key is the old path without its
 * leading slash, with slashes as hyphens, so each old address appears once.
 */
export const oldAddress = {
  path: 'forbidden',
  data: Joi.object({
    from: pagePath.required(),
    to: pagePath.required().invalid(Joi.ref('from')).messages({
      'any.invalid': '{{#label}} must not be the same as from'
    })
  }),
  key: (data) => data.from.slice(1).replaceAll('/', '-')
}
