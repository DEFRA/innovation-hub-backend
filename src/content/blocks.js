import Joi from 'joi'

import { diagrams } from './diagrams.js'
import { video as videoFields } from './kinds/fields.js'

/**
 * Prose in the content model is a list of blocks: headings, paragraphs, lists and quotes, holding
 * runs of text that may be emphasised, strong, code or a link. A few blocks place something within the
 * prose without holding copy: a break, a video, or a diagram the site draws itself, by name.
 * Nothing else is allowed, so copy can never carry markup, scripts or styles to a page.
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

// Code shows text as written, so it may look like markup, such as `<a>`; it is escaped all the same.
const textRun = Joi.object({
  text: Joi.when('code', {
    is: true,
    then: Joi.string().min(1),
    otherwise: text
  }).required(),
  emphasis: Joi.boolean(),
  strong: Joi.boolean(),
  code: Joi.boolean()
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
  // A list drawn as steps, one leading to the next
  style: Joi.string().valid('flow'),
  items: Joi.array()
    .items(Joi.array().items(Joi.link('#block')).min(1))
    .min(1)
    .required()
})

// Quoted lines, each its own paragraph
const quote = Joi.object({
  type: Joi.string().valid('quote').required(),
  blocks: Joi.array().items(paragraph).min(1).required()
})

// A visual pause between parts of the prose
const pause = Joi.object({
  type: Joi.string().valid('break').required()
})

const video = Joi.object({
  type: Joi.string().valid('video').required(),
  ...videoFields
})

// A diagram the site draws itself; its words are content of their own, found by its name
const diagram = Joi.object({
  type: Joi.string().valid('diagram').required(),
  name: Joi.string()
    .valid(...diagrams)
    .required()
})

const block = Joi.alternatives()
  .conditional('.type', {
    switch: [
      { is: 'heading', then: heading },
      { is: 'paragraph', then: paragraph },
      { is: 'list', then: list },
      { is: 'quote', then: quote },
      { is: 'break', then: pause },
      { is: 'video', then: video },
      { is: 'diagram', then: diagram }
    ],
    otherwise: Joi.forbidden().messages({
      'any.unknown':
        '{{#label}} must be a heading, paragraph, list, quote, break, video or diagram'
    })
  })
  .id('block')

/** A prose field: one or more blocks. */
export const blocks = Joi.array().items(block).min(1).meta({ form: 'prose' })
