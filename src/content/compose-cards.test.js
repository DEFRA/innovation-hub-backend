import { readFile } from 'node:fs/promises'
import path from 'node:path'

import { fixturePackageFolder } from '#/services/seed-fixtures.js'
import { fieldsFromItem, newCardKept } from './card-fields.js'
import { validateItem } from './kinds/index.js'
import {
  cardItem,
  composeCards,
  mostFlavours,
  placementProblem,
  placesIn
} from './compose-cards.js'

// Made-up content only: the fixture package's items
const { items } = JSON.parse(
  await readFile(path.join(fixturePackageFolder, 'items.json'), 'utf8')
)
const experiments = items.filter((item) => item.kind === 'experiment')
const areaOf = (key, from = items) =>
  from.find((item) => item.kind === 'area' && item.key === key)
const byKey = (a, b) => `${a.kind}/${a.key}`.localeCompare(`${b.kind}/${b.key}`)

/** A published card carried in from an experiment item, as the switch carries them. */
function carriedIn(item) {
  const { fields, kept } = fieldsFromItem(item.data)
  const area = areaOf(item.data.area)
  const placement = { area: area.key, role: item.data.role }
  if (area.data.template === 'themes') {
    area.data.groups.forEach((group, index) => {
      const at = group.entries.findIndex(({ idea }) => idea === item.data.id)
      if (at !== -1) Object.assign(placement, { group: index, position: at })
    })
  } else {
    placement.position = item.order
  }
  return {
    status: 'published',
    hidden: false,
    number: item.data.id,
    path: item.path,
    illustration: item.data.example.illustration,
    placement,
    fields,
    kept
  }
}

/** A new card, approved and placed: what review adds over what its author wrote. */
const newCard = (placement, changes = {}) => ({
  status: 'published',
  hidden: false,
  number: 101,
  path: '/experiment/a-made-up-new-card',
  illustration: 'media/illustrations/made-up.svg',
  placement,
  fields: {
    title: 'A made-up new card',
    roleNote: 'A made-up line about it.',
    problem: 'A made-up problem.',
    theIdea: 'A made-up idea.',
    example: { scene: 'A made-up scene.' },
    smallestExperiment: { first: 'Try a made-up thing.' },
    connectedIdeas: { defraWork: ['Made-up work'] },
    meta: { standaloneNote: 'It stands alone.' },
    value: {
      whereNote: 'Made-up places.',
      who: 'Made-up people.',
      what: 'Made-up things.',
      howMuch: 'A made-up amount.',
      stats: [{ figure: '42', label: 'made-up figures' }]
    },
    explore: { hypothesis: 'A made-up hypothesis.' },
    evidence: { who: 'Made-up people said so.' }
  },
  kept: newCardKept(),
  ...changes
})

const carried = experiments.map(carriedIn)

describe('composing the cards into a version', () => {
  test('the cards carried in from a version give back the same version', () => {
    const { items: composed, leftOut } = composeCards(items, carried)

    expect([...composed].sort(byKey)).toEqual([...items].sort(byKey))
    expect(leftOut).toEqual([])
  })

  test('a new card in a themes area joins its group, at its place, with its number, title and line', () => {
    const { items: composed } = composeCards(items, [
      ...carried,
      newCard({ area: 'made-up-area', role: 'basic', group: 0, position: 1 })
    ])

    const area = areaOf('made-up-area', composed)
    expect(area.data.groups[0].entries.map(({ idea }) => idea)).toEqual([
      1,
      101,
      12,
      15,
      undefined
    ])
    expect(area.data.groups[0].entries[1]).toEqual({
      idea: 101,
      title: 'A made-up new card',
      line: 'A made-up line about it.'
    })
    // Its page is listed in the area where its entry is
    const inArea = composed
      .filter(
        (item) =>
          item.kind === 'experiment' && item.data.area === 'made-up-area'
      )
      .sort((a, b) => a.order - b.order)
      .map((item) => item.data.id)
    expect(inArea).toEqual([1, 101, 12, 15])
    // The version it came from is unchanged
    expect(areaOf('made-up-area').data.groups[0].entries).toHaveLength(4)
  })

  test('a new hub flavour or wild card comes after the area’s others', () => {
    const { items: composed } = composeCards(items, [
      ...carried,
      newCard({ area: 'made-up-wild', role: 'wildcard' })
    ])

    const card = composed.find((item) => item.data.id === 101)
    expect(card).toMatchObject({
      kind: 'experiment',
      key: 'a-made-up-new-card',
      path: '/experiment/a-made-up-new-card',
      order: 2,
      data: {
        id: 101,
        area: 'made-up-wild',
        role: 'wildcard',
        title: 'A made-up new card',
        example: { illustration: 'media/illustrations/made-up.svg' }
      }
    })
  })

  test('a card’s item is its kept parts with its published fields over them, in the kind’s shape', () => {
    const item = cardItem(
      newCard({ area: 'made-up-wild', role: 'wildcard', position: 2 })
    )

    expect(item.data.problem).toEqual([
      { type: 'paragraph', content: [{ text: 'A made-up problem.' }] }
    ])
    expect(item.data.exampleStyle).toBe('scene')
    expect(validateItem(item)).toEqual([])
  })

  test.each([
    ['a draft', { status: 'draft' }],
    ['a card sent for review', { status: 'submitted' }],
    ['a hidden card', { hidden: true }]
  ])('leaves out %s', (_, changes) => {
    const { items: composed } = composeCards(items, [
      ...carried,
      newCard({ area: 'made-up-wild', role: 'wildcard' }, changes)
    ])

    expect(composed.some((item) => item.data.id === 101)).toBe(false)
  })

  test('names the experiments no card replaced, and drops them', () => {
    const [first, ...others] = carried

    const { items: composed, leftOut } = composeCards(items, others)

    expect(leftOut).toEqual(['a-made-up-curated-experiment'])
    expect(
      composed.some((item) => item.key === 'a-made-up-curated-experiment')
    ).toBe(false)
    expect(first.number).toBe(1)
  })

  test('a hidden card is not left out: the service still has it, and its address', () => {
    const [first, ...others] = carried

    const { leftOut, hiddenPaths } = composeCards(items, [
      { ...first, hidden: true },
      ...others
    ])

    expect(leftOut).toEqual([])
    expect([...hiddenPaths]).toEqual([first.path])
  })

  test('a hidden card leaves its themes entry; shown again, it comes back at its place in its own words', () => {
    const hiding = carried.map((card) =>
      card.number === 12 ? { ...card, hidden: true } : card
    )
    const entries = (from) =>
      areaOf('made-up-area', from).data.groups[0].entries.map(
        ({ idea, title }) => [idea, title]
      )

    const { items: hidden } = composeCards(items, hiding)
    const { items: shown } = composeCards(hidden, carried)

    expect(entries(hidden).map(([idea]) => idea)).toEqual([1, 15, undefined])
    expect(hidden.some((item) => item.data.id === 12)).toBe(false)
    expect(entries(shown)[1]).toEqual([
      12,
      carried.find(({ number }) => number === 12).fields.title
    ])
    expect(shown.some((item) => item.data.id === 12)).toBe(true)
  })

  test('a hidden card leaves every lane, and comes back to those it chose when shown', () => {
    const lane = (from, key) =>
      from.find((item) => item.kind === 'inspirationLane' && item.key === key)
        .data.ideas
    const choosing = carried.map((card) =>
      card.number === 13
        ? {
            ...card,
            placement: { ...card.placement, people: ['made-up-wild'] }
          }
        : card
    )
    const hiding = choosing.map((card) =>
      card.number === 13 || card.number === 6 ? { ...card, hidden: true } : card
    )

    const { items: hidden } = composeCards(items, hiding)
    const { items: shown } = composeCards(hidden, choosing)

    expect(lane(hidden, 'made-up-wild')).toEqual([])
    // A card whose people were never chosen is left where it is
    expect(lane(hidden, 'made-up-hub')).toEqual([6])
    expect(lane(shown, 'made-up-wild')).toEqual([13])
  })

  test('refuses a card placed in an area the version lacks', () => {
    expect(() =>
      composeCards(items, [newCard({ area: 'no-such-area', role: 'basic' })])
    ).toThrow('Card 101 is placed in an area the version lacks: no-such-area')
  })
})

describe('where an area takes a new card', () => {
  test('a themes area takes a basic card in any of its groups', () => {
    expect(placesIn(areaOf('made-up-area'), items)).toEqual({
      area: 'made-up-area',
      name: expect.any(String),
      template: 'themes',
      role: 'basic',
      groups: [
        {
          name: expect.any(String),
          entries: [
            { number: 1, title: 'A made-up curated experiment' },
            { number: 12, title: 'A made-up basic' },
            { number: 15, title: 'A made-up plain card' },
            { title: 'An idea with no page yet' }
          ]
        },
        { name: expect.any(String), entries: expect.any(Array) }
      ]
    })
  })

  test.each([
    ['made-up-hub', 'flavour'],
    ['made-up-wild', 'wildcard']
  ])('%s takes a %s', (key, role) => {
    expect(placesIn(areaOf(key), items)).toMatchObject({ role })
  })

  test.each(['made-up-sequence', 'made-up-stages'])(
    '%s takes none: its layout is fixed',
    (key) => {
      expect(placesIn(areaOf(key), items).refused).toMatch(
        /^A new card cannot go in .+: its layout is fixed$/
      )
    }
  )

  test('a hub that already draws the most flavours takes none', () => {
    const full = [
      ...items,
      ...Array.from({ length: mostFlavours - 3 }, (_, index) => ({
        kind: 'experiment',
        key: `made-up-flavour-${index}`,
        data: { id: 200 + index, area: 'made-up-hub', role: 'flavour' }
      }))
    ]

    expect(placesIn(areaOf('made-up-hub'), full).refused).toMatch(
      /already shows 8 flavours/
    )
  })
})

describe('checking a placement', () => {
  test.each([
    [{ area: 'made-up-area', role: 'basic', group: 1, position: 2 }],
    [{ area: 'made-up-area', role: 'basic', group: 0 }],
    [{ area: 'made-up-wild', role: 'wildcard' }]
  ])('accepts %o', (placement) => {
    expect(placementProblem(placement, items)).toBeUndefined()
  })

  test.each([
    [{ area: 'no-such-area', role: 'basic' }, 'Choose an area of the pack'],
    [{ area: 'made-up-sequence', role: 'unlocked' }, /its layout is fixed$/],
    [{ area: 'made-up-wild', role: 'basic' }, /is a wildcard card$/],
    [{ area: 'made-up-area', role: 'basic', group: 2 }, /^Choose a group in /],
    [
      { area: 'made-up-area', role: 'basic', group: 1, position: 3 },
      /^Choose a place in /
    ]
  ])('refuses %o', (placement, problem) => {
    expect(placementProblem(placement, items)).toMatch(problem)
  })

  test('a card already in a fixed area keeps its place there', () => {
    expect(
      placementProblem({ area: 'made-up-sequence', role: 'core' }, items, {
        number: 2
      })
    ).toBeUndefined()
  })
})
