import Joi from 'joi'

import { blocks } from '../blocks.js'
import {
  ideaNumber,
  illustration,
  looks,
  mediaPath,
  text,
  token,
  video
} from './fields.js'

const texts = Joi.array().items(text)

// How an experiment's example section shows its example (research R4)
export const exampleStyles = [
  // Its own scene, or each perspective's, on a canvas with a diagram
  'canvas',
  // As canvas, but each perspective shows the farming example of the original experiment with
  // the perspective's number
  'canvas-farming',
  // The original experiment with the same number: its example in each domain, as tabs
  'domains',
  // The original experiment with the same number: its example
  'original',
  // Its own scene as a narrative, with any video last
  'scene'
]

// The domains an experiment's benefits can be tagged with
export const whereTags = ['farming', 'waste', 'trade']

// A flow of steps drawn from text: a caption, a description for assistive technology, and each
// step, with an optional line under each
const flowDiagram = Joi.object({
  caption: text.required(),
  description: text.required(),
  steps: texts.min(1).required(),
  stepDetails: texts
    .min(1)
    .custom((details, helpers) =>
      details.length === helpers.state.ancestors[0].steps?.length
        ? details
        : helpers.error('any.invalid')
    )
}).messages({ 'any.invalid': '{{#label}} must have one line for each step' })

// Cards, each with a heading and a line of text
const cards = Joi.array()
  .items(Joi.object({ heading: text.required(), body: text.required() }))
  .min(1)

// How an experiment sits in its area, which decides how its area page and its own page show it
export const experimentRoles = [
  'core',
  'next-phase',
  'unlocked',
  'flavour',
  'stage',
  'wildcard',
  'basic'
]

/**
 * An experiment with a page of its own, at /experiment/<key>: one of the curated pack's, or one of
 * the basics, which today's site adapts from the original experiments. Its `id` is its idea number;
 * `area` is the key of the area it belongs to, and `order` its place there.
 */
export const experiment = {
  path: 'required',
  data: Joi.object({
    id: ideaNumber.required(),
    area: token.required(),
    title: text.required(),
    role: Joi.string()
      .valid(...experimentRoles)
      .required(),
    roleNote: text.required(),
    problem: blocks.required(),
    theIdea: blocks.required(),
    // Without a scene of its own, an experiment's page shows its original experiment's example
    exampleStyle: Joi.string()
      .valid(...exampleStyles)
      .required(),
    example: Joi.object({
      scene: blocks,
      illustration: illustration.required(),
      video: Joi.object({
        ...video,
        // Where a canvas places it: under its drawing, or above its scene. Otherwise it comes
        // after the canvas
        placement: Joi.string().valid('under-drawing', 'above-scene'),
        // A video with a voiceover has controls, its captions and these words, instead of
        // playing silently on a loop
        narration: Joi.object({
          label: text.required(),
          caption: text.required()
        })
      }).with('narration', 'captions'),
      variants: Joi.array()
        .items(
          Joi.object({
            id: ideaNumber.required(),
            label: text.required(),
            scene: blocks.required(),
            illustration: illustration.required(),
            linksTo: ideaNumber,
            diagram: flowDiagram
          })
        )
        .min(1),
      // A canvas's diagram: a flow of steps, or one the site draws, by name
      diagram: flowDiagram,
      drawing: Joi.string().valid(
        'inquiry-stack',
        'assembly-line-api',
        'assembly-line-ui'
      ),
      // The perspective tabs come after the drawing rather than before the canvas
      tabsAfterDrawing: Joi.boolean(),
      // Screens shown one at a time above the scene, by name
      screens: Joi.string().valid('delivery-passport'),
      // Diagrams drawn above the example's card, or inside it after the example, by name
      diagramAbove: Joi.string().valid('evidence-stack'),
      diagramBelow: Joi.string().valid(
        'prevent-reconcile',
        'proactive-funding'
      ),
      // The example's card has no frame
      unframed: Joi.boolean()
    }).required(),
    // Section headings and labels this experiment words differently from the page's own
    headings: Joi.object({
      evidence: text,
      ideaNote: text,
      why: text,
      smallest: text,
      hypothesis: text,
      howItCouldWork: text,
      stillToLearn: text,
      caution: text
    }).min(1),
    // Headings this experiment words differently in the printed pack, which keeps the page's own
    // for the rest, whatever its screen page shows
    printHeadings: Joi.object({
      why: text,
      howItCouldWork: text,
      stillToLearn: text,
      caution: text,
      smallest: text
    }).min(1),
    // Parts of the idea shown as cards under its first paragraph: phases in order, each leading to
    // the next, with what each phase covers and when to go on (phases); separate parts instead of
    // the idea's note (parts); or aims after the idea's note (aims)
    ideaCards: Joi.object({
      style: Joi.string().valid('phases', 'parts', 'aims').required(),
      title: text.required(),
      cards: cards.required(),
      scopes: Joi.object({ first: text.required(), later: text.required() }),
      condition: text
    }),
    smallestExperiment: Joi.object({
      first: text.required(),
      detail: blocks,
      // The experiment as phases in order: what comes before them, and when to go on, in
      // paragraphs (the page runs them together; the printed pack keeps them apart)
      steps: Joi.object({
        intro: texts.min(1),
        cards: cards.required(),
        condition: texts.min(1)
      })
    })
      .oxor('detail', 'steps')
      .required(),
    value: Joi.object({
      where: text,
      // The domains `where` names, in its order, each shown as a tag; without them the page shows
      // `where` as it is
      whereTags: Joi.array()
        .items(Joi.string().valid(...whereTags))
        .min(1)
        .unique(),
      whereNote: text.required(),
      who: text.required(),
      what: text.required(),
      howMuch: text.required(),
      stats: Joi.array()
        .items(Joi.object({ figure: text.required(), label: text.required() }))
        .required(),
      points: texts
    }).required(),
    connectedIdeas: Joi.object({
      // An idea with no number is named in the pack but has no page yet
      inPack: Joi.array()
        .items(Joi.object({ idea: ideaNumber, title: text.required() }))
        .required(),
      defraWork: texts.required(),
      note: text,
      // The experiment's page shows the note too, not only the publication
      noteOnPage: Joi.boolean()
    }).required(),
    examples: Joi.array().items(
      Joi.object({
        id: ideaNumber.required(),
        title: text.required(),
        line: text.required(),
        reachFor: text.required(),
        limit: text.required(),
        illustration: illustration.required()
      })
    ),
    examplesNote: text,
    meta: Joi.object({
      size: text,
      standalone: Joi.boolean().required(),
      standaloneNote: text.required()
    }).required(),
    explore: Joi.object({
      hypothesis: blocks,
      howItCouldWork: blocks,
      aiRole: blocks,
      stillToLearn: blocks,
      caution: blocks
    }).required(),
    evidence: Joi.object({
      who: text.required(),
      quotes: Joi.array()
        .items(Joi.object({ text: text.required(), role: text }))
        .required(),
      narrative: blocks,
      gap: text,
      findings: Joi.array()
        .items(
          Joi.object({
            title: text.required(),
            body: blocks,
            items: Joi.array()
              .items(
                Joi.object({
                  figure: text,
                  text: text.required(),
                  source: text.required()
                })
              )
              .min(1)
              .required()
          })
        )
        .min(1)
    }).required(),
    // An image shown with the idea, such as a poster
    figure: Joi.object({
      media: mediaPath.required(),
      alt: text.required(),
      caption: text,
      width: Joi.number().integer().min(1).required(),
      height: Joi.number().integer().min(1).required()
    }),
    // Common questions, grouped by topic
    questions: Joi.object({
      title: text.required(),
      intro: text.required(),
      groups: Joi.array()
        .items(
          Joi.object({
            title: text.required(),
            questions: texts.min(1).required()
          })
        )
        .min(1)
        .required()
    }),
    looks
  }),
  pathFor: (key) => `/experiment/${key}`
}
