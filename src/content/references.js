import { matchPaths, setPath, stringsIn } from './field-paths.js'

/**
 * What one entry names that another entry is (spec 006 research R2), in one table. Forms offer
 * their choices from it, a publish checks it, and a removal finds what still uses an entry.
 * Pure: it works on a version's items.
 */

const named = (kind) => ({ kind, by: 'name' })
const keyed = (kind) => ({ kind, by: 'key' })

// The kinds whose key is an idea's number
export const numberedKinds = [
  'assessment',
  'makeOrBreak',
  'deliveryTeamFit',
  'setAside',
  'pipelineNote',
  'priorityOutcomeMap'
]

/** For each kind, the fields that name something, and what: see `targets`. */
const references = {
  originalExperiment: {
    'capabilities[]': 'capability',
    'primaryTags[]': 'tag',
    horizon: 'horizon',
    'strategy.primaryMission': 'mission',
    'strategy.secondaryMission': 'mission',
    'relatedExperimentIds[]': 'original'
  },
  experiment: {
    area: 'area',
    'connectedIdeas.inPack[].idea': 'card',
    'example.variants[].linksTo': 'card'
  },
  area: {
    'alsoShows[]': 'card',
    'groups[].entries[].idea': 'card',
    'loop[].idea': 'card'
  },
  pack: {
    'navigation[].area': 'area',
    'landing.sections[].starts[].slug': 'cardKey',
    'landing.voices[]': 'voice',
    'merged[].idea': 'original',
    'merged[].into': 'card'
  },
  assessment: { call: 'portfolioCall' },
  deliveryTeamFit: { lead: 'deliveryTeam', 'alsoFits[]': 'deliveryTeam' },
  theme: { 'ideas[]': 'original' },
  persona: { 'matches[].idea': 'original' },
  inspirationPerson: { link: 'path' },
  inspirationLane: {
    area: 'area',
    branchFrom: 'area',
    'people[].person': 'person',
    'ideas[]': 'card'
  },
  visionOutcome: { 'people[]': 'person' },
  personStory: { person: 'person' },
  canvas: { 'ideas[]': 'card' },
  scoredItem: {
    canvas: 'canvas',
    'ideas[]': 'card',
    'placedBy.quadrant': 'quadrant'
  },
  setAside: { reason: 'setAsideReason' },
  investment: { 'recommendations[].items[].scored': 'scoredItem' },
  pipelineNote: {
    rating: 'pipelineRating',
    'work[].relation': 'pipelineRelation',
    'work[].initiative': 'pipelineInitiative'
  },
  priorityOutcomeMap: { 'outcomes[]': 'priorityOutcome' },
  oldAddress: { to: 'path' }
}

/** What each name may be: how to list them from a version's items, as `{ value, text, of }`. */
const entriesOf = {
  capability: named('capability'),
  tag: named('tag'),
  priorityOutcome: named('priorityOutcome'),
  area: keyed('area'),
  portfolioCall: keyed('portfolioCall'),
  deliveryTeam: keyed('deliveryTeam'),
  person: keyed('inspirationPerson'),
  canvas: keyed('canvas'),
  scoredItem: keyed('scoredItem'),
  pipelineInitiative: keyed('pipelineInitiative')
}

const nameIn = (item) =>
  item.data.name ?? item.data.title ?? item.data.label ?? item.key

const idOf = (item) => `${item.kind}/${item.key}`
const pad = (number) => String(number).padStart(2, '0')
const numbered = (item) => ({
  value: item.data.id,
  text: `${pad(item.data.id)} ${item.data.title}`,
  of: idOf(item)
})

/** Reads a version's items once, and answers what any field may name. */
export function referencesIn(items) {
  const byKind = Map.groupBy(items, (item) => item.kind)
  const of = (kind) => byKind.get(kind) ?? []
  const keysOf = (kind, key, field, textOf) =>
    Object.entries(
      of(kind).find((item) => item.key === key)?.data[field] ?? {}
    ).map(([value, each]) => ({
      value,
      text: textOf(each),
      of: `${kind}/${key}`
    }))

  const makers = {
    card: () => of('experiment').map(numbered).sort(byNumber),
    original: () => of('originalExperiment').map(numbered).sort(byNumber),
    cardKey: () =>
      of('experiment').map((item) => ({
        ...numbered(item),
        value: item.key
      })),
    mission: () =>
      of('transformationMission').map((item) => ({
        value: item.data.code,
        text: `${item.data.code}: ${item.data.name}`,
        of: idOf(item)
      })),
    horizon: () => {
      const all = of('horizon').map((item) => ({
        value: item.data.name,
        text: item.data.name,
        of: idOf(item)
      }))
      // One horizon, or a move from one to another
      return [
        ...all,
        ...all.flatMap((from) =>
          all
            .filter((to) => to !== from)
            .map((to) => ({
              value: `${from.value} -> ${to.value}`,
              text: `${from.text} to ${to.text}`,
              of: [from.of, to.of]
            }))
        )
      ]
    },
    voice: () =>
      of('inspirationPerson')
        .filter((item) => item.data.question)
        .map((item) => ({
          value: item.key,
          text: nameIn(item),
          of: idOf(item)
        })),
    path: () =>
      items
        .filter((item) => item.path)
        .map((item) => ({
          value: item.path,
          text: item.path,
          of: idOf(item)
        }))
        .sort((a, b) => a.value.localeCompare(b.value)),
    setAsideReason: () =>
      (of('investment')[0]?.data.setAsideReasons ?? []).map((reason) => ({
        value: reason.key,
        text: reason.name,
        of: 'investment/investment'
      })),
    quadrant: () =>
      keysOf('investment', 'investment', 'quadrants', (each) => each.name),
    pipelineRating: () =>
      keysOf(
        'pipelineCheck',
        'pipeline-check',
        'ratings',
        ({ label }) => label
      ),
    pipelineRelation: () =>
      keysOf('pipelineCheck', 'pipeline-check', 'relations', (text) => text)
  }
  for (const [target, { kind, by }] of Object.entries(entriesOf)) {
    makers[target] = () =>
      of(kind).map((item) => ({
        value: by === 'name' ? item.data.name : item.key,
        text: nameIn(item),
        of: idOf(item)
      }))
  }

  const made = new Map()
  const optionsFor = (target) => {
    if (!made.has(target)) made.set(target, makers[target]())
    return made.get(target)
  }

  return {
    of,
    /** For a form: the choices of the field with this pattern, or null if it names nothing. */
    chooser: (kind) => (pattern) => {
      const target = references[kind]?.[pattern]
      return target ? optionsFor(target) : null
    },
    /** Every place an item names something: `{ path, value, target, found }`. */
    namedBy: (item) =>
      Object.entries(references[item.kind] ?? {}).flatMap(([pattern, target]) =>
        matchPaths(item.data, pattern).map(({ path, value }) => ({
          path,
          value,
          target,
          found: optionsFor(target).find((option) => option.value === value)
        }))
      )
  }
}

const byNumber = (a, b) => a.value - b.value

// The page that holds the words of each diagram a card names
const diagramPages = {
  'assembly-line-api': 'diagram-assembly-line',
  'assembly-line-ui': 'diagram-assembly-line'
}
const diagramPage = (name) => diagramPages[name] ?? `diagram-${name}`
const cardDiagrams = [
  'example.drawing',
  'example.screens',
  'example.diagramAbove',
  'example.diagramBelow'
]

/**
 * Every problem between a version's items, each `{ id, where, field, message }`. The `id` is the
 * same for the same problem in another version, so a publish can tell the problems it brings from
 * ones already there. `hidden` holds the numbers and paths of hidden cards, which may still be
 * named.
 */
export function referenceProblems(
  items,
  { hiddenNumbers = new Set(), hiddenPaths = new Set() } = {}
) {
  const refs = referencesIn(items)
  const problems = []
  const say = (item, field, message) =>
    problems.push({
      id: `${idOf(item)} ${message}`,
      where: idOf(item),
      field,
      message
    })
  const ideas = new Set([
    ...refs.of('experiment').map(({ data }) => data.id),
    ...refs.of('originalExperiment').map(({ data }) => data.id),
    ...hiddenNumbers
  ])
  const paths = new Set([
    ...items.map(({ path }) => path).filter(Boolean),
    ...hiddenPaths
  ])

  for (const item of items) {
    for (const { path, value, target, found } of refs.namedBy(item)) {
      const isHidden =
        (target === 'card' && hiddenNumbers.has(value)) ||
        (target === 'path' && hiddenPaths.has(value))
      if (!found && !isHidden) {
        say(
          item,
          path,
          target === 'voice'
            ? `${value} is not a person with a question`
            : `${value} is not in the pack`
        )
      }
    }

    if (numberedKinds.includes(item.kind) && !ideas.has(Number(item.key))) {
      say(item, '', `Idea ${item.key} is not in the pack`)
    }

    for (const { path, value } of linksIn(item.data)) {
      const target = value.replace(/[?#].*$/, '')
      if (!paths.has(target)) {
        say(item, path, `The link to ${value} goes to a page that is not there`)
      }
    }

    for (const { path, name } of diagramsIn(item)) {
      if (!refs.of('page').some(({ key }) => key === diagramPage(name))) {
        say(item, path, `The diagram ${name} has no words`)
      }
    }
  }

  const places = new Map()
  for (const canvas of refs.of('canvas')) {
    canvas.data.ideas.forEach((idea, index) => {
      if (places.has(idea)) {
        say(
          canvas,
          `ideas[${index}]`,
          `Idea ${idea} is also on the canvas ${places.get(idea)}`
        )
      }
      places.set(idea, canvas.data.name)
    })
  }
  for (const aside of refs.of('setAside')) {
    if (places.has(Number(aside.key))) {
      say(
        aside,
        '',
        `Idea ${aside.key} is set aside and is also on the canvas ${places.get(Number(aside.key))}`
      )
    }
  }

  for (const investment of refs.of('investment')) {
    const seen = new Set()
    for (const { path, value } of matchPaths(
      investment.data,
      'recommendations[].items[].scored'
    )) {
      if (seen.has(value)) {
        say(investment, path, `${value} is recommended twice`)
      }
      seen.add(value)
    }
  }

  return problems
}

/** Links to the Hub's own pages in an item's prose, as `[{ path, value }]`. */
function linksIn(data) {
  return stringsIn(data).filter(
    ({ path, value }) => /(^|\.)link$/.test(path) && value.startsWith('/')
  )
}

function diagramsIn(item) {
  const placed = []
  const visit = (value, path) => {
    if (Array.isArray(value)) {
      value.forEach((each, index) => visit(each, `${path}[${index}]`))
    } else if (value && typeof value === 'object') {
      if (value.type === 'diagram') placed.push({ path, name: value.name })
      else {
        for (const [name, each] of Object.entries(value)) {
          visit(each, path ? `${path}.${name}` : name)
        }
      }
    }
  }
  visit(item.data, '')
  if (item.kind === 'experiment') {
    for (const pattern of cardDiagrams) {
      for (const { path, value } of matchPaths(item.data, pattern)) {
        placed.push({ path, name: value })
      }
    }
  }
  return placed
}

/** The entries that name this one, as their `kind/key`, once each, leaving itself out. */
export function usedBy(items, { kind, key, path }) {
  const id = `${kind}/${key}`
  const refs = referencesIn(items)
  return [
    ...new Set(
      items
        .filter((item) => idOf(item) !== id)
        .filter(
          (item) =>
            refs
              .namedBy(item)
              .some(({ found }) => [found?.of].flat().includes(id)) ||
            (path &&
              linksIn(item.data).some(
                ({ value }) => value.replace(/[?#].*$/, '') === path
              ))
        )
        .map(idOf)
    )
  ]
}

// The kinds other entries name by their words rather than by a key
const renamed = { capability: 1, tag: 1, horizon: 1, priorityOutcome: 1 }

/**
 * The entries that change when this one is given a new name, as they are to be: everything that
 * names it by its words names it by the new ones.
 */
export function renamedWith(items, { kind, key }, newName) {
  const old = items.find((item) => item.kind === kind && item.key === key)
  if (!renamed[kind] || !old || old.data.name === newName) return []
  const oldName = old.data.name

  return items.flatMap((item) => {
    const fields = Object.entries(references[item.kind] ?? {}).filter(
      ([, target]) => target === kind
    )
    if (fields.length === 0) return []
    const changed = structuredClone(item)
    let any = false
    for (const [pattern] of fields) {
      for (const { path, value } of matchPaths(item.data, pattern)) {
        const next = value
          .split(' -> ')
          .map((each) => (each === oldName ? newName : each))
          .join(' -> ')
        if (next !== value) {
          any = true
          setPath(changed.data, path, next)
        }
      }
    }
    return any ? [changed] : []
  })
}
