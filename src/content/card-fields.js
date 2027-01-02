import { blocksToMarkdown, markdownToBlocks } from './prose.js'

/**
 * The fields the playcard form edits, by section, as data-model.md "Card fields" sets them. Each
 * is a field of the `experiment` kind at the same path. A card holds them in `fields`, in the
 * shape of the item's data, except that prose is held as the Hub's Markdown, as people wrote it;
 * it becomes blocks when the card's item is built. The rest of the item, which the form does not
 * edit, is held in `kept`.
 *
 * Types:
 *   text      a line of plain text
 *   prose     the Hub's Markdown (see prose.js); some fields take paragraphs only, as the
 *             printed pack shows them as paragraphs
 *   texts     a list of lines of plain text
 *   stats     a list of { figure, label }
 *   quotes    a list of { text, role }
 *   findings  a list of { title, items: [{ figure, text, source }] }
 *
 * Limits are characters, counted as the form's character count counts them (string length). Each
 * is set a little above the longest the pack's cards had when the service began keeping them, so
 * an editor can open any of them and save it unchanged.
 */

const text = (path, label, limit, more = {}) => ({
  path,
  label,
  type: 'text',
  limit,
  needed: true,
  ...more
})

const prose = (path, label, limit, more = {}) => ({
  path,
  label,
  type: 'prose',
  limit,
  needed: false,
  ...more
})

export const sections = [
  {
    key: 'about',
    title: 'About the card',
    fields: [
      text('title', 'Title', 80, { missing: 'Enter a title' }),
      text('roleNote', 'A line about the card', 450)
    ]
  },
  {
    key: 'problem',
    title: 'The problem',
    fields: [
      prose('problem', 'The problem', 2000, {
        needed: true,
        paragraphsOnly: true
      })
    ]
  },
  {
    key: 'idea',
    title: 'The idea',
    fields: [
      prose('theIdea', 'The idea', 2000, { needed: true, paragraphsOnly: true })
    ]
  },
  {
    key: 'example',
    title: 'An example',
    fields: [
      // A card whose example comes from elsewhere, such as its original experiment, may have
      // no scene of its own; a card that shows its own scene needs one
      prose('example.scene', 'The example', 2000, {
        needed: (kept) => kept.exampleStyle === 'scene'
      })
    ]
  },
  {
    key: 'smallest',
    title: 'The smallest experiment',
    fields: [
      text('smallestExperiment.first', 'The first thing to try', 450),
      // A card that sets out its experiment as steps has no detail besides them
      prose(
        'smallestExperiment.detail',
        'More about the smallest experiment',
        2000,
        { unless: 'smallestExperiment.steps' }
      )
    ]
  },
  {
    key: 'value',
    title: 'The value',
    fields: [
      text('value.whereNote', 'Where it adds value', 450),
      text('value.who', 'Who it helps', 450),
      text('value.what', 'What it changes', 450),
      text('value.howMuch', 'How much it could be worth', 450),
      {
        path: 'value.stats',
        label: 'Figures',
        type: 'stats',
        needed: false,
        maxItems: 6,
        limits: { figure: 20, label: 250 }
      },
      {
        path: 'value.points',
        label: 'Points of value',
        type: 'texts',
        needed: false,
        maxItems: 10,
        limit: 200
      }
    ]
  },
  {
    key: 'connected',
    title: 'Connected ideas',
    fields: [
      {
        path: 'connectedIdeas.defraWork',
        label: 'Related Defra work',
        type: 'texts',
        needed: true,
        maxItems: 6,
        limit: 200
      }
    ]
  },
  {
    key: 'standalone',
    title: 'How it stands alone',
    fields: [text('meta.standaloneNote', 'How it stands alone', 300)]
  },
  {
    key: 'explore',
    title: 'Still to explore',
    fields: [
      prose('explore.hypothesis', 'The hypothesis', 2000, {
        needed: true,
        paragraphsOnly: true
      }),
      prose('explore.howItCouldWork', 'How it could work', 2500),
      prose('explore.aiRole', 'The part AI plays', 2000),
      prose('explore.stillToLearn', 'What we still need to learn', 2000),
      prose('explore.caution', 'A note of caution', 2000)
    ]
  },
  {
    key: 'evidence',
    title: 'The evidence',
    fields: [
      text('evidence.who', 'Who the evidence comes from', 350),
      {
        path: 'evidence.quotes',
        label: 'Quotes',
        type: 'quotes',
        needed: false,
        maxItems: 6,
        limits: { text: 400, role: 100 }
      },
      prose('evidence.narrative', 'The story of the evidence', 3500),
      {
        path: 'evidence.findings',
        label: 'Findings',
        type: 'findings',
        needed: false,
        maxItems: 6,
        maxSubItems: 6,
        limits: { title: 120, figure: 20, text: 300, source: 200 }
      }
    ]
  }
]

export const cardFields = sections.flatMap((section) =>
  section.fields.map((field) => ({ ...field, section: section.key }))
)

// The parts of an experiment the form does not show but people read on its page, by name, so the
// form can say what it leaves as it is (FR-025)
const keptPartNames = {
  ideaCards: 'The idea’s cards',
  'smallestExperiment.steps': 'The smallest experiment’s steps',
  'example.variants': 'The example’s perspectives',
  'example.video': 'The example’s video',
  'example.diagram': 'The example’s diagram',
  'example.drawing': 'The example’s drawing',
  'example.diagramAbove': 'The diagram above the example',
  'example.diagramBelow': 'The diagram below the example',
  'example.screens': 'The example’s screens',
  examples: 'The examples of the idea',
  examplesNote: 'The note on the examples',
  figure: 'The figure',
  questions: 'Common questions',
  headings: 'Headings worded for this card',
  printHeadings: 'Headings worded for the printed pack',
  'value.where': 'Where it adds value, in short',
  'meta.size': 'The size of the experiment',
  'connectedIdeas.note': 'The note on connected ideas',
  'evidence.gap': 'The gap in the evidence'
}

/** The parts of a card's item the form does not edit, for a new card: the plain layout's. */
export function newCardKept() {
  return {
    exampleStyle: 'scene',
    meta: { standalone: true },
    connectedIdeas: { inPack: [] }
  }
}

/**
 * Splits an experiment item's data into the form's fields and what it keeps as it is. A form field
 * whose value the form cannot show, such as findings with prose of their own, is kept too. Returns
 * `{ fields, kept, keptParts }`; keptParts names, in plain words, each kept part people read.
 */
export function fieldsFromItem(data) {
  const fields = {}
  const kept = structuredClone(data)

  for (const field of cardFields) {
    const value = getAt(data, field.path)
    if (value === undefined) {
      continue
    }
    if (!canShow(field, value)) {
      continue
    }
    setAt(
      fields,
      field.path,
      field.type === 'prose' ? blocksToMarkdown(value) : structuredClone(value)
    )
    deleteAt(kept, field.path)
  }

  return { fields, kept: prune(kept), keptParts: keptPartsOf(kept) }
}

/** The paths of the parts a card keeps that people read on its page, form fields among them. */
export const keptPartPaths = (kept) =>
  [...cardFields.map(({ path }) => path), ...Object.keys(keptPartNames)].filter(
    (path) => !isBlank(getAt(kept, path))
  )

/** The names of those parts, in plain words. */
export function keptPartsOf(kept) {
  const names = {
    ...Object.fromEntries(cardFields.map(({ path, label }) => [path, label])),
    ...keptPartNames
  }
  return keptPartPaths(kept).map((path) => names[path])
}

// The form shows each list item's own fields and nothing more
function canShow(field, value) {
  const only = (item, keys) =>
    item &&
    typeof item === 'object' &&
    Object.keys(item).every((key) => keys.includes(key))

  switch (field.type) {
    case 'text':
      return typeof value === 'string'
    case 'prose':
      return Array.isArray(value)
    case 'texts':
      return (
        Array.isArray(value) && value.every((item) => typeof item === 'string')
      )
    case 'stats':
      return (
        Array.isArray(value) &&
        value.every((item) => only(item, ['figure', 'label']))
      )
    case 'quotes':
      return (
        Array.isArray(value) &&
        value.every((item) => only(item, ['text', 'role']))
      )
    case 'findings':
      return (
        Array.isArray(value) &&
        value.every(
          (finding) =>
            only(finding, ['title', 'items']) &&
            finding.items.every((item) =>
              only(item, ['figure', 'text', 'source'])
            )
        )
      )
    default:
      return false
  }
}

/** The form's fields this card offers: a field that would clash with a kept part is not offered. */
export function fieldsFor(kept) {
  return cardFields.filter(
    (field) => !field.unless || getAt(kept, field.unless) === undefined
  )
}

/** Whether the card needs the field before it can be sent. */
export function isNeeded(field, kept) {
  return typeof field.needed === 'function' ? field.needed(kept) : field.needed
}

/**
 * The card's sections as the form shows them: each with the fields it offers this card, their
 * labels, types and limits, and whether each is needed. Sections with nothing to offer are left out.
 */
export function formFor(kept) {
  const offered = fieldsFor(kept).map(({ path }) => path)
  return sections
    .map(({ key, title, fields }) => ({
      key,
      title,
      fields: fields
        .filter((field) => offered.includes(field.path))
        .map((field) => ({
          path: field.path,
          label: field.label,
          type: field.type,
          needed: Boolean(isNeeded(field, kept)),
          ...pick(field, [
            'limit',
            'limits',
            'maxItems',
            'maxSubItems',
            'paragraphsOnly'
          ])
        }))
    }))
    .filter(({ fields }) => fields.length > 0)
}

const pick = (object, keys) =>
  Object.fromEntries(
    keys.filter((key) => key in object).map((key) => [key, object[key]])
  )

/**
 * A card's item data for its preview, at any point: each field it needs and has not yet got says
 * so in its place, as "The problem: not written yet", so the page has every part a sent card has.
 */
export function previewData(fields, kept) {
  const filled = structuredClone(fields)
  for (const path of missingFields(fields, kept)) {
    const field = cardFields.find((each) => each.path === path)
    const placeholder = `${field.label}: not written yet`
    setAt(filled, path, field.type === 'texts' ? [placeholder] : placeholder)
  }
  return itemData(filled, kept)
}

/** The paths of the fields the card needs that are still blank. */
export function missingFields(fields, kept) {
  return fieldsFor(kept)
    .filter((field) => isNeeded(field, kept))
    .filter((field) => isBlank(getAt(fields, field.path)))
    .map((field) => field.path)
}

/**
 * What is wrong with a card's fields, each `{ path, text }` in plain words, for the form to show by
 * its field. Saving checks limits and that prose can be read; sending checks too that each field
 * the card needs is there. `previous` is the card's fields as saved before, whose videos and
 * diagrams may be kept.
 */
export function checkFields(
  fields,
  kept,
  { sending = false, previous = {} } = {}
) {
  const problems = []
  const problem = (path, text) => problems.push({ path, text })

  for (const field of fieldsFor(kept)) {
    const value = getAt(fields, field.path)

    if (isBlank(value)) {
      if (sending && isNeeded(field, kept)) {
        problem(field.path, field.missing ?? `Enter ${lowerFirst(field.label)}`)
      }
      continue
    }

    switch (field.type) {
      case 'text':
        checkText(problem, field.path, field.label, value, field.limit)
        break
      case 'prose': {
        checkText(problem, field.path, field.label, value, field.limit)
        const before = getAt(previous, field.path)
        const keep =
          typeof before === 'string'
            ? markdownToBlocks(before, { trusted: true }).blocks
            : []
        const { blocks, problems: proseProblems } = markdownToBlocks(value, {
          keep
        })
        for (const text of proseProblems) {
          problem(field.path, text)
        }
        if (
          field.paragraphsOnly &&
          blocks.some(({ type }) => type !== 'paragraph')
        ) {
          problem(
            field.path,
            `${field.label} can hold only paragraphs, as the printed pack shows it that way. Remove any heading, list, quote or marker`
          )
        }
        break
      }
      default:
        checkList(problem, field, value)
    }
  }

  // A field the form does not offer this card must not be filled in
  for (const field of cardFields) {
    if (
      !fieldsFor(kept).includes(field) &&
      !isBlank(getAt(fields, field.path))
    ) {
      problem(field.path, `${field.label} cannot be used on this card`)
    }
  }

  return problems
}

function checkText(problem, path, label, value, limit) {
  if (typeof value !== 'string') {
    problem(path, `${label} must be text`)
  } else if (value.length > limit) {
    problem(
      path,
      `${label} must be ${limit.toLocaleString('en-GB')} characters or fewer`
    )
  }
}

function checkList(problem, field, value) {
  if (!Array.isArray(value)) {
    problem(field.path, `${field.label} must be a list`)
    return
  }
  if (value.length > field.maxItems) {
    problem(field.path, `${field.label} can have up to ${field.maxItems}`)
  }

  value.forEach((item, index) => {
    const at = `${field.path}[${index}]`
    const number = index + 1
    switch (field.type) {
      case 'texts':
        checkText(problem, at, `${field.label} ${number}`, item, field.limit)
        break
      case 'stats':
        checkParts(problem, at, `Figure ${number}`, item, field.limits, [
          'figure',
          'label'
        ])
        break
      case 'quotes':
        checkParts(
          problem,
          at,
          `Quote ${number}`,
          item,
          field.limits,
          ['text'],
          {
            text: 'what was said'
          }
        )
        break
      case 'findings':
        checkParts(problem, at, `Finding ${number}`, item, field.limits, [
          'title'
        ])
        if (!Array.isArray(item?.items) || item.items.length === 0) {
          problem(`${at}.items`, `Finding ${number} needs at least one item`)
        } else if (item.items.length > field.maxSubItems) {
          problem(
            `${at}.items`,
            `Finding ${number} can have up to ${field.maxSubItems} items`
          )
        } else {
          item.items.forEach((entry, entryIndex) =>
            checkParts(
              problem,
              `${at}.items[${entryIndex}]`,
              `Finding ${number}, item ${entryIndex + 1}`,
              entry,
              field.limits,
              ['text', 'source'],
              { text: 'what was found' }
            )
          )
        }
        break
    }
  })
}

// A list item's parts in the form's words, for its messages
const partWords = {
  figure: 'the figure',
  label: 'what it measures',
  role: 'the role of who said it',
  title: 'a title',
  source: 'where it comes from'
}

// A list item's parts: those named `needed` must be filled in; each within its limit
function checkParts(problem, at, label, item, limits, needed, words = {}) {
  const wordsFor = { ...partWords, ...words }
  for (const part of needed) {
    if (isBlank(item?.[part])) {
      problem(`${at}.${part}`, `${label} needs ${wordsFor[part]}`)
    }
  }
  for (const [part, limit] of Object.entries(limits)) {
    const value = item?.[part]
    if (!isBlank(value)) {
      checkText(
        problem,
        `${at}.${part}`,
        `${label}: ${wordsFor[part]}`,
        value,
        limit
      )
    }
  }
}

/**
 * Builds an experiment item's data from what the card keeps and its fields: prose as blocks, and
 * blank fields left out. The card's fields were checked when they were saved.
 */
export function itemData(fields, kept) {
  const data = structuredClone(kept)

  for (const field of fieldsFor(kept)) {
    const value = getAt(fields, field.path)
    if (isBlank(value)) {
      continue
    }
    setAt(
      data,
      field.path,
      field.type === 'prose'
        ? markdownToBlocks(value, { trusted: true }).blocks
        : structuredClone(value)
    )
  }

  // Lists the kind needs, even empty, and the objects that hold the form's sections
  for (const path of [
    'value.stats',
    'evidence.quotes',
    'connectedIdeas.inPack'
  ]) {
    if (getAt(data, path) === undefined) {
      setAt(data, path, [])
    }
  }
  if (data.explore === undefined) {
    data.explore = {}
  }

  return data
}

function isBlank(value) {
  return (
    value === undefined ||
    value === null ||
    (typeof value === 'string' && value.trim() === '') ||
    (Array.isArray(value) && value.length === 0)
  )
}

// "The problem" becomes "the problem"; "Related Defra work" keeps its capital D
const lowerFirst = (label) => label.charAt(0).toLowerCase() + label.slice(1)

export function getAt(object, path) {
  return path
    .split('.')
    .reduce((value, key) => (value == null ? undefined : value[key]), object)
}

export function setAt(object, path, value) {
  const keys = path.split('.')
  const last = keys.pop()
  let target = object
  for (const key of keys) {
    target[key] ??= {}
    target = target[key]
  }
  target[last] = value
}

function deleteAt(object, path) {
  const keys = path.split('.')
  const last = keys.pop()
  const parent = keys.reduce((value, key) => value?.[key], object)
  if (parent) {
    delete parent[last]
  }
}

// Objects left empty once the form's fields are taken out
function prune(value) {
  if (Array.isArray(value) || value === null || typeof value !== 'object') {
    return value
  }
  for (const [key, entry] of Object.entries(value)) {
    value[key] = prune(entry)
    if (
      value[key] &&
      typeof value[key] === 'object' &&
      !Array.isArray(value[key]) &&
      Object.keys(value[key]).length === 0
    ) {
      delete value[key]
    }
  }
  return value
}
