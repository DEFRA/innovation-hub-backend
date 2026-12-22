import Joi from 'joi'

import { fieldName, mediaPath, text, token } from './fields.js'

const texts = Joi.array().items(text)
// An empty alt marks an image as decorative
const image = {
  media: mediaPath.required(),
  alt: Joi.string().allow('').required()
}
const box = {
  x: Joi.number().required(),
  y: Joi.number().required(),
  w: Joi.number().positive().required(),
  h: Joi.number().positive().required()
}
// An image drawn in a box, with the image's own offset and size inside it
const framedImage = Joi.object({
  ...image,
  width: Joi.number().positive().required(),
  height: Joi.number().positive().required(),
  crop: Joi.object(box).required()
})
const stats = Joi.array()
  .items(Joi.object({ figure: text.required(), detail: text }))
  .min(1)
  .required()
const note = Joi.object({
  paragraphs: texts.min(1).required(),
  list: texts.min(1)
})

// Each layout of poster, and what it holds
const layouts = {
  // Who they are, the systems they pull data from, and what it costs
  systems: {
    portrait: Joi.object(image).required(),
    quotes: Joi.array()
      .items(Joi.object({ text: text.required() }))
      .min(1)
      .required(),
    howTheyWork: Joi.object({ title: text.required(), stats }).required(),
    tools: Joi.array()
      .items(
        Joi.object({
          id: token.required(),
          name: text.required(),
          detail: text,
          icon: mediaPath.required()
        })
      )
      .min(1)
      .required(),
    cost: Joi.object({
      title: text.required(),
      burden: text.required(),
      stats
    }).required()
  },
  // Their working day as a run of steps, with a quote over an illustration
  steps: {
    steps: Joi.array()
      .items(
        Joi.object({
          text: text.required(),
          icon: token.required(),
          tag: token
        })
      )
      .min(1)
      .required(),
    quote: text.required(),
    illustration: Joi.object(image).required()
  },
  // A portrait between what they see today and why it falls short, then a wishlist
  profile: {
    portrait: Joi.object({ ...image, caption: text.required() }).required(),
    context: texts.min(1).required(),
    gap: Joi.object({
      finding: text.required(),
      quote: text.required(),
      notes: texts.min(1).required()
    }).required(),
    quote: text.required(),
    wishlist: Joi.array()
      .items(Joi.object({ title: text.required(), detail: text.required() }))
      .min(1)
      .required()
  },
  // A portrait and a quote, with blocks of notes around them
  notes: {
    portrait: Joi.object({
      ...image,
      width: Joi.number().positive().required(),
      height: Joi.number().positive().required(),
      crop: Joi.object({
        ...box,
        imageTop: Joi.number().required(),
        imageHeight: Joi.number().positive().required()
      }).required()
    }).required(),
    blocks: Joi.array()
      .items(
        Joi.object({
          paragraphs: Joi.array()
            .items(Joi.object({ text: text.required(), strong: Joi.boolean() }))
            .min(1)
            .required(),
          note
        })
      )
      .min(1)
      .required(),
    quote: text.required(),
    quoteNote: note
  },
  // A large illustration behind a quote, with a portrait, notes or a list
  scene: {
    landscape: framedImage.keys({ fade: Joi.boolean() }).required(),
    portrait: framedImage,
    quote: texts.min(1).required(),
    notes: texts.min(1),
    lead: text,
    list: texts.min(1),
    card: Joi.boolean()
  },
  // A headline over a grid of themes, each an icon, a title and a note
  icons: {
    title: text.required(),
    themes: Joi.array()
      .items(
        Joi.object({
          title: text.required(),
          detail: texts.min(1).required(),
          icon: mediaPath.required()
        })
      )
      .min(1)
      .required()
  },
  // A leader's quote and a pull quote beside example screens
  examples: {
    voice: Joi.object({ ...image, role: text.required() }).required(),
    quote: text.required(),
    title: text.required(),
    examples: Joi.object({
      integration: Joi.object(image).required(),
      naturalCapital: Joi.object({
        ...image,
        heading: text.required(),
        tags: texts.min(1).required()
      }).required(),
      scenario: Joi.object({
        ...image,
        heading: text.required(),
        list: Joi.array()
          .items(
            Joi.object({
              strong: text,
              text: text.required(),
              strongFirst: Joi.boolean()
            })
          )
          .min(1)
          .required()
      }).required()
    }).required()
  }
}

const base = {
  person: token.required(),
  part: Joi.number().integer().min(2),
  team: text,
  need: text,
  // The pieces of artwork its layout draws besides its images, by name, such as portraitGlow
  artwork: Joi.object().pattern(fieldName, mediaPath).min(1)
}
const layoutNames = Object.keys(layouts)

/**
 * One poster of a person's story, at /inspired-by/<person>, or /inspired-by/<person>/<part> for
 * a later part. Its key is the person's key, with `-part-<n>` for a later part. Every poster has
 * the person (by key) and its layout; the layout decides the rest.
 */
export const personStory = {
  path: 'required',
  data: Joi.alternatives().conditional('.layout', {
    switch: Object.entries(layouts).map(([layout, fields]) => ({
      is: layout,
      then: Joi.object({
        ...base,
        layout: Joi.string().valid(layout).required(),
        ...fields
      })
    })),
    otherwise: Joi.object({
      ...base,
      layout: Joi.string()
        .valid(...layoutNames)
        .required()
    }).unknown()
  }),
  key: (data) => (data.part ? `${data.person}-part-${data.part}` : data.person),
  pathFor: (key) => `/inspired-by/${key.replace(/-part-(\d+)$/, '/$1')}`
}
