import Joi from 'joi'

/**
 * Prose in the content model is a list of blocks: headings, paragraphs and lists, holding runs of
 * text that may be emphasised, strong or a link. Nothing else is allowed, so copy can never carry
 * markup, scripts or styles to a page.
 */

// A path on the Hub: one leading slash, not two (which would leave the site), and no spaces or
// backslashes.
const hubPath = /^\/(?![/\\])[^\s\\]*$/

// Something that looks like an HTML tag or comment. Text is always escaped when it is shown, so
// this is about catching copy that was meant to be markup, not about safety.
const markup = /<\/?[a-z][^>]*>|<!--/i

const text = Joi.string()
  .min(1)
  .custom((value, helpers) =>
    markup.test(value) ? helpers.error('string.markup') : value
  )
  .messages({ 'string.markup': '{{#label}} must not hold markup' })

const textRun = Joi.object({
  text: text.required(),
  emphasis: Joi.boolean(),
  strong: Joi.boolean()
})

const link = Joi.alternatives()
  .try(
    Joi.string().pattern(hubPath),
    Joi.string().uri({ scheme: ['https'] }),
    Joi.string()
      .pattern(/^mailto:/)
      .custom((value, helpers) =>
        Joi.string().email().validate(value.slice('mailto:'.length)).error
          ? helpers.error('any.invalid')
          : value
      )
  )
  .messages({
    'alternatives.match':
      '{{#label}} must be a path on the Hub, an https: address or a mailto: address'
  })

const linkRun = Joi.object({
  link: link.required(),
  content: Joi.array().items(textRun).min(1).required()
})

// Choosing the run's schema by whether it has a link keeps each error specific.
const run = Joi.alternatives().conditional('.link', {
  is: Joi.exist(),
  then: linkRun,
  otherwise: textRun
})

const inline = Joi.array().items(run).min(1)

const heading = Joi.object({
  type: Joi.string().valid('heading').required(),
  level: Joi.number().integer().min(2).max(4).required(),
  content: inline.required()
})

const paragraph = Joi.object({
  type: Joi.string().valid('paragraph').required(),
  content: inline.required()
})

const list = Joi.object({
  type: Joi.string().valid('list').required(),
  ordered: Joi.boolean().required(),
  items: Joi.array()
    .items(Joi.array().items(Joi.link('#block')).min(1))
    .min(1)
    .required()
})

const block = Joi.alternatives()
  .conditional('.type', {
    switch: [
      { is: 'heading', then: heading },
      { is: 'paragraph', then: paragraph },
      { is: 'list', then: list }
    ],
    otherwise: Joi.forbidden().messages({
      'any.unknown': '{{#label}} must be a heading, paragraph or list'
    })
  })
  .id('block')

/** A prose field: one or more blocks. */
export const blocks = Joi.array().items(block).min(1)
