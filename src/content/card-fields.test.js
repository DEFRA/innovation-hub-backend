import { readFile } from 'node:fs/promises'
import path from 'node:path'

import { fixturePackageFolder } from '#/services/seed-fixtures.js'
import { experiment } from './kinds/experiment.js'
import {
  cardFields,
  checkFields,
  fieldsFor,
  fieldsFromItem,
  formFor,
  itemData,
  newCardKept,
  previewData,
  sections
} from './card-fields.js'

const { items } = JSON.parse(
  await readFile(path.join(fixturePackageFolder, 'items.json'), 'utf8')
)
const madeUpCards = items.filter((item) => item.kind === 'experiment')

// A new card's fields, filled in as an author might
const newFields = () => ({
  title: 'A made-up card',
  roleNote: 'A made-up line about the card.',
  problem: 'A made-up problem, with **strong** words.',
  theIdea: 'A made-up idea.\n\nWith a second paragraph.',
  example: { scene: 'A made-up scene.' },
  smallestExperiment: { first: 'Try a made-up thing.' },
  value: {
    whereNote: 'Made-up places.',
    who: 'Made-up people.',
    what: 'Made-up things.',
    howMuch: 'A made-up amount.',
    stats: [{ figure: '42', label: 'made-up figures' }]
  },
  connectedIdeas: { defraWork: ['Made-up work'] },
  meta: { standaloneNote: 'It stands alone, made up.' },
  explore: { hypothesis: 'A made-up hypothesis.' },
  evidence: { who: 'Made-up people said so.' }
})

describe('the form’s fields', () => {
  test('are each an experiment field, in sections, with a label', () => {
    expect(sections.map(({ key }) => key)).toEqual([
      'about',
      'problem',
      'idea',
      'example',
      'smallest',
      'value',
      'connected',
      'standalone',
      'explore',
      'evidence'
    ])
    for (const field of cardFields) {
      expect(field.label).toEqual(expect.any(String))
      expect(Object.keys(experiment.data.describe().keys)).toContain(
        field.path.split('.')[0]
      )
    }
  })

  test.each(madeUpCards.map((item) => [item.key, item]))(
    'the made-up card %s splits into fields and kept parts, saves as it is, and builds back the same',
    (_key, item) => {
      const { fields, kept } = fieldsFromItem(item.data)

      expect(itemData(fields, kept)).toEqual(item.data)
      expect(checkFields(fields, kept, { previous: fields })).toEqual([])
    }
  )

  test('holds prose as Markdown, and names the parts the form leaves as they are', () => {
    const card = madeUpCards.find(({ data }) => data.example.variants)
    const { fields, kept, keptParts } = fieldsFromItem(card.data)

    expect(fields.problem).toEqual(expect.any(String))
    expect(kept.example.variants).toEqual(card.data.example.variants)
    expect(kept.problem).toBeUndefined()
    expect(keptParts).toContain('The example’s perspectives')
  })

  test('keeps a form field whose value the form cannot show, and names it', () => {
    const card = structuredClone(madeUpCards[0])
    card.data.evidence.findings = [
      {
        title: 'Made-up finding',
        body: [{ type: 'paragraph', content: [{ text: 'Made-up' }] }],
        items: [{ text: 'Made-up', source: 'Made-up source' }]
      }
    ]

    const { fields, kept, keptParts } = fieldsFromItem(card.data)

    expect(fields.evidence.findings).toBeUndefined()
    expect(kept.evidence.findings).toEqual(card.data.evidence.findings)
    expect(keptParts).toContain('Findings')
    expect(itemData(fields, kept)).toEqual(card.data)
  })

  test('a new card’s fields build a valid experiment, once it is placed', () => {
    const data = itemData(newFields(), newCardKept())
    const placed = {
      ...data,
      id: 101,
      area: 'made-up-area',
      role: 'basic',
      example: { ...data.example, illustration: 'media/images/made-up.svg' }
    }

    expect(experiment.data.validate(placed).error).toBeUndefined()
    expect(data.theIdea[1]).toEqual(
      expect.objectContaining({ type: 'paragraph' })
    )
    expect(data.evidence.quotes).toEqual([])
    expect(data.connectedIdeas.inPack).toEqual([])
  })

  test('the made-up plain card is what the form makes of a new card, once placed', () => {
    const plain = madeUpCards.find(({ key }) => key === 'made-up-plain')
    const { fields, kept, keptParts } = fieldsFromItem(plain.data)
    const { id, area, role, example, ...rest } = kept

    expect(keptParts).toEqual([])
    expect({
      ...rest,
      example: { ...example, illustration: undefined }
    }).toEqual({
      ...newCardKept(),
      example: { illustration: undefined }
    })
    expect(checkFields(fields, kept, { sending: true })).toEqual([])
  })

  test('leaves blank fields out of the item', () => {
    const fields = newFields()
    fields.explore.caution = '  '
    fields.value.points = []

    const data = itemData(fields, newCardKept())

    expect(data.explore).not.toHaveProperty('caution')
    expect(data.value).not.toHaveProperty('points')
  })
})

describe('#checkFields', () => {
  test('a card being saved may leave needed fields blank', () => {
    expect(checkFields({ title: 'Only a title' }, newCardKept())).toEqual([])
  })

  test('a card being sent needs each needed field, said in plain words', () => {
    const problems = checkFields({}, newCardKept(), { sending: true })

    expect(problems).toContainEqual({ path: 'title', text: 'Enter a title' })
    expect(problems).toContainEqual({
      path: 'connectedIdeas.defraWork',
      text: 'Enter related Defra work'
    })
    expect(problems).toContainEqual({
      path: 'example.scene',
      text: 'Enter the example'
    })
    expect(problems.map(({ path }) => path)).not.toContain('explore.caution')
  })

  test('a card that shows another card’s example needs no scene of its own', () => {
    const problems = checkFields(
      {},
      { ...newCardKept(), exampleStyle: 'original' },
      {
        sending: true
      }
    )

    expect(problems.map(({ path }) => path)).not.toContain('example.scene')
  })

  test('refuses text over its limit, and prose the Hub cannot show', () => {
    const fields = {
      ...newFields(),
      title: 'x'.repeat(81),
      problem: '<b>Made-up</b>',
      value: { ...newFields().value, points: Array(11).fill('A point') }
    }

    expect(checkFields(fields, newCardKept())).toEqual([
      { path: 'title', text: 'Title must be 80 characters or fewer' },
      { path: 'problem', text: 'Web page code (HTML) cannot be used here' },
      { path: 'value.points', text: 'Points of value can have up to 10' }
    ])
  })

  test('the problem, idea and hypothesis take paragraphs only, as print shows them', () => {
    const fields = {
      ...newFields(),
      theIdea: 'A made-up idea.\n\n- One part\n- Another part'
    }

    expect(checkFields(fields, newCardKept())).toEqual([
      {
        path: 'theIdea',
        text: 'The idea can hold only paragraphs, as the printed pack shows it that way. Remove any heading, list, quote or marker'
      }
    ])
  })

  test('names each list item that is missing a part or too long', () => {
    const fields = {
      ...newFields(),
      value: {
        ...newFields().value,
        stats: [{ figure: '1'.repeat(21), label: '' }]
      },
      evidence: {
        who: 'Made-up',
        quotes: [{ role: 'A made-up role' }],
        findings: [{ title: 'Made-up', items: [] }]
      }
    }

    expect(checkFields(fields, newCardKept())).toEqual([
      { path: 'value.stats[0].label', text: 'Figure 1 needs what it measures' },
      {
        path: 'value.stats[0].figure',
        text: 'Figure 1: the figure must be 20 characters or fewer'
      },
      { path: 'evidence.quotes[0].text', text: 'Quote 1 needs what was said' },
      {
        path: 'evidence.findings[0].items',
        text: 'Finding 1 needs at least one item'
      }
    ])
  })

  test('names a finding’s missing parts in the form’s words', () => {
    const fields = {
      ...newFields(),
      evidence: {
        who: 'Made-up',
        findings: [{ items: [{ figure: '3' }] }]
      }
    }

    expect(checkFields(fields, newCardKept())).toEqual([
      { path: 'evidence.findings[0].title', text: 'Finding 1 needs a title' },
      {
        path: 'evidence.findings[0].items[0].text',
        text: 'Finding 1, item 1 needs what was found'
      },
      {
        path: 'evidence.findings[0].items[0].source',
        text: 'Finding 1, item 1 needs where it comes from'
      }
    ])
  })

  test('keeps a video the field already had, and refuses a new one', () => {
    const video = '[[video: media/videos/made-up.mp4]]'
    const fields = { explore: { howItCouldWork: `Before\n\n${video}` } }

    expect(checkFields(fields, newCardKept(), { previous: fields })).toEqual([])
    expect(checkFields(fields, newCardKept()).map(({ path }) => path)).toEqual([
      'explore.howItCouldWork'
    ])
  })

  test('a card that sets out its experiment as steps cannot have detail besides', () => {
    const kept = {
      ...newCardKept(),
      smallestExperiment: { steps: { cards: [{ heading: 'A', body: 'B' }] } }
    }

    expect(fieldsFor(kept).map(({ path }) => path)).not.toContain(
      'smallestExperiment.detail'
    )
    expect(
      checkFields({ smallestExperiment: { detail: 'Made-up' } }, kept)
    ).toEqual([
      {
        path: 'smallestExperiment.detail',
        text: 'More about the smallest experiment cannot be used on this card'
      }
    ])
  })

  test('gives the form each section a new card has, with its fields’ labels, limits and needs', () => {
    const form = formFor(newCardKept())

    expect(form.map(({ key }) => key)).toEqual(sections.map(({ key }) => key))
    expect(form[0]).toEqual({
      key: 'about',
      title: 'About the card',
      fields: [
        {
          path: 'title',
          label: 'Title',
          type: 'text',
          needed: true,
          limit: 80
        },
        {
          path: 'roleNote',
          label: 'A line about the card',
          type: 'text',
          needed: true,
          limit: 450
        }
      ]
    })
    expect(form.find(({ key }) => key === 'example').fields[0].needed).toBe(
      true
    )
    expect(form.find(({ key }) => key === 'idea').fields[0]).toMatchObject({
      paragraphsOnly: true
    })
  })

  test('leaves out what a card cannot hold, and what it does not need', () => {
    const form = formFor({
      ...newCardKept(),
      exampleStyle: 'original',
      smallestExperiment: { steps: [] }
    })

    expect(
      form.find(({ key }) => key === 'smallest').fields.map(({ path }) => path)
    ).toEqual(['smallestExperiment.first'])
    expect(form.find(({ key }) => key === 'example').fields[0].needed).toBe(
      false
    )
  })

  test('fills each needed field still blank with a placeholder, for the preview', () => {
    const data = previewData(
      { title: 'A made-up title', value: { who: 'Made-up people' } },
      newCardKept()
    )
    const paragraph = (text) => [{ type: 'paragraph', content: [{ text }] }]

    expect(data.title).toBe('A made-up title')
    expect(data.value.who).toBe('Made-up people')
    expect(data.roleNote).toBe('A line about the card: not written yet')
    expect(data.problem).toEqual(paragraph('The problem: not written yet'))
    expect(data.connectedIdeas.defraWork).toEqual([
      'Related Defra work: not written yet'
    ])
    expect(data.explore.howItCouldWork).toBeUndefined()
    expect(
      experiment.data.validate({
        ...data,
        id: 101,
        area: 'made-up-area',
        role: 'basic',
        example: { ...data.example, illustration: 'media/images/made-up.svg' }
      }).error
    ).toBeUndefined()
  })
})
