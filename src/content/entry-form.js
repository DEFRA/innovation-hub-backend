import { kinds } from './kinds/index.js'
import { pageShapes } from './kinds/page-shapes.js'
import { getPath, setPath } from './field-paths.js'
import { blocksToMarkdown, markdownToBlocks } from './prose.js'

/**
 * An editor's form for any kind of content, described from the schema that checks it (spec 006
 * research R1). Pure: no database and no content of its own.
 *
 * A form's values (`form`) have the shape of the entry's data, except that prose is Markdown, and
 * a field may hold what was typed before it is right: a number as text, a blank where something is
 * needed. An image's description is null until it is given, or '' once it is marked as decoration.
 *
 * - `toForm` and `fromForm` turn data into values and back, with every problem in plain words.
 * - `formFields` gives the tree of fields, groups and lists the admin service draws.
 * - `applyValues` and `applyAction` change the values by what the page sent.
 */

export const limits = { text: 4000, prose: 20_000, items: 60 }

// Extensions a file field may take, to find which ones its own pattern allows
const extensions = [
  'png',
  'jpg',
  'jpeg',
  'webp',
  'svg',
  'mp4',
  'vtt',
  'pptx',
  'docx',
  'md',
  'html'
]

/** Parts of each kind kept as they are, besides the codes its schema marks. */
const fixedParts = {
  area: ['template', 'number', 'loop[].idea'],
  experiment: ['id', 'area', 'role', 'exampleStyle'],
  inspirationLane: ['area', 'ideas', 'branchFrom', 'map'],
  investment: [],
  originalExperiment: ['id', 'exportVisibility'],
  personStory: ['person', 'part', 'layout', 'artwork'],
  // Its key is made from it
  oldAddress: ['from'],
  transformationMission: ['code'],
  page: []
}

// Lists whose length the site's own templates depend on: their items can be reworded only
const fixedLists = {
  area: ['groups', 'loop'],
  pack: ['navigation', 'landing.sections'],
  investment: ['quadrants']
}

// List items that belong to something else, so are not removed here: a themes area's entry for a
// card is the card's own place (hiding the card takes it away)
const keptItems = {
  area: { 'groups[].entries': (item) => item?.idea !== undefined }
}

// Names that read badly when only split into words
const labels = {
  alt: 'Description of the image, for people who cannot see it',
  fte: 'Full-time people needed',
  line: 'One-line description',
  alsoFits: 'Other teams it fits',
  lead: 'Best-placed team',
  alsoShows: 'Cards from other areas also shown here',
  scored: 'Scored idea',
  'scores.s': 'Strategy score',
  'scores.e': 'Value to people score',
  'scores.r': 'Reach score',
  'scores.d': 'Deliverability score',
  why: 'Why',
  whatIsAnIip: 'What an IIP is',
  slug: 'Card',
  into: 'Merged into',
  data: 'Content'
}

/** A field's name in plain words: `navStoriesLinkText` is "Nav stories link text". */
export function labelFor(path) {
  const plain = path.replace(/\[\d*\]/g, '')
  const names = plain.split('.')
  const last = names.at(-1)
  const known = labels[names.slice(-2).join('.')] ?? labels[last]
  if (known) return known
  const words = last
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replaceAll('-', ' ')
    .toLowerCase()
    .replace(/\bnav\b/g, 'menu')
    .replace(/\bmeta\b/g, 'browser')
    .replace(/\balt\b/g, 'image description')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

const irregular = { People: 'Person', Criteria: 'Criterion' }
const singular = (label) =>
  irregular[label] ??
  (label.replace(/ies$/, 'y').replace(/(?<!s)s$/, '') || label)

// --- The schema, as a tree ---------------------------------------------------------------------

const described = new Map()

function describe(kind) {
  if (!described.has(kind)) described.set(kind, kinds[kind].data.describe())
  return described.get(kind)
}

const metaOf = (desc) =>
  Object.assign({}, ...(desc.metas ?? [])).form ?? undefined
const isNeeded = (desc) => desc.flags?.presence === 'required'
const minimum = (desc) =>
  (desc.rules ?? []).find(({ name }) => name === 'min')?.args.limit
const allowed = (desc) =>
  (desc.allow ?? []).filter((value) => typeof value !== 'object')

/** Chooses among a schema's alternatives by the value: a poster by its layout, text or a list. */
function settle(desc, value) {
  if (desc.type !== 'alternatives') return desc
  for (const match of desc.matches) {
    if (match.switch) {
      const by = getPath(value, match.ref.path.join('.'))
      const found = match.switch.find(({ is }) => allowed(is).includes(by))
      if (found) return { ...found.then, flags: { ...found.then.flags } }
    }
  }
  const schemas = desc.matches.map(({ schema }) => schema).filter(Boolean)
  const wanted = Array.isArray(value) ? 'array' : 'string'
  const chosen = schemas.find(({ type }) => type === wanted)
  if (!chosen) {
    throw new Error('A field has alternatives its form cannot choose between')
  }
  return chosen
}

function extensionsFor(desc) {
  const patterns = (desc.rules ?? [])
    .filter(({ name }) => name === 'pattern')
    .map(({ args }) => args.regex)
    .map((regex) => new RegExp(regex.replace(/^\/|\/[a-z]*$/g, '')))
  return extensions.filter((extension) =>
    patterns.every((pattern) => pattern.test(`media/a.${extension}`))
  )
}

/**
 * The tree of a value's parts, each `{ type, path, pattern, needed, … }`: `object` with its
 * `parts`, `list` with its `items`, or one field: `text`, `prose`, `number`, `yesno`, `choice`,
 * `description` (of an image), `media`, or `fixed`, which a form keeps and never shows.
 */
function tree(
  kind,
  desc,
  value,
  path = '',
  pattern = '',
  chosen = () => null,
  shown = () => true
) {
  const settled = settle(desc, value)
  const meta = metaOf(settled)
  const about = { path, pattern, needed: isNeeded(desc), value }

  if (fixedParts[kind]?.includes(pattern) || !shown(pattern)) {
    return { ...about, type: 'fixed' }
  }
  const options = chosen(pattern, value)
  if (options) {
    return {
      ...about,
      type: 'choice',
      options,
      isNumber: settled.type === 'number'
    }
  }
  if (meta === 'prose') return { ...about, type: 'prose' }
  if (meta === 'media') {
    return { ...about, type: 'media', accepts: extensionsFor(settled) }
  }
  if (meta === 'code') return { ...about, type: 'fixed' }

  switch (settled.type) {
    case 'object': {
      const next = (name) => (path ? `${path}.${name}` : name)
      const nextPattern = (name) => (pattern ? `${pattern}.${name}` : name)
      const own = Object.entries(settled.keys ?? {})
      const named = new Set(own.map(([name]) => name))
      // An image's size is read from its file as it is uploaded
      const sized = own.some(([, each]) => metaOf(each) === 'media')
      const rule = settled.patterns?.[0]?.rule
      const extra = rule
        ? namesIn(kind, pattern, value)
            .filter((name) => !named.has(name))
            .map((name) => [
              name,
              { ...rule, flags: { ...rule.flags, presence: 'required' } }
            ])
        : []
      return {
        ...about,
        type: 'object',
        parts: [...own, ...extra].map(([name, each]) => [
          name,
          sized && ['width', 'height'].includes(name)
            ? {
                ...about,
                path: next(name),
                value: value?.[name],
                type: 'fixed'
              }
            : tree(
                kind,
                each,
                value?.[name],
                next(name),
                nextPattern(name),
                chosen,
                shown
              )
        ])
      }
    }
    case 'array': {
      const [item] = settled.items
      const list = Array.isArray(value) ? value : []
      return {
        ...about,
        type: 'list',
        least: minimum(settled) ?? 0,
        item,
        fixedLength:
          kind === 'page' ||
          fixedLists[kind]?.includes(pattern) ||
          holdsCode(item, `${pattern}[]`, chosen),
        keeps: keptItems[kind]?.[pattern] ?? (() => false),
        items: list.map((each, index) =>
          tree(
            kind,
            { ...item, flags: { ...item.flags, presence: 'required' } },
            each,
            `${path}[${index}]`,
            `${pattern}[]`,
            chosen,
            shown
          )
        )
      }
    }
    case 'number':
      return { ...about, type: 'number' }
    case 'boolean':
      return { ...about, type: 'yesno' }
    case 'string':
      if (settled.flags?.only) {
        return {
          ...about,
          type: 'choice',
          options: allowed(settled).map((each) => ({
            value: each,
            text: labelFor(each)
          }))
        }
      }
      return {
        ...about,
        type: allowed(settled).includes('') ? 'description' : 'text'
      }
    default:
      throw new Error(`A form cannot show a ${settled.type} field: ${pattern}`)
  }
}

// A page's text is in the order its template lists it; anything more comes after
function namesIn(kind, pattern, value) {
  const names = Object.keys(value ?? {})
  if (kind !== 'page') return names
  const order = pageOrder.get(pattern) ?? new Map()
  return names.sort(
    (a, b) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity)
  )
}
const pageOrder = new Map(
  ['text', 'prose', 'media'].map((map) => [
    map,
    new Map(
      Object.values(pageShapes)
        .flatMap((shape) => shape[map])
        .map((name, index) => [name, index])
    )
  ])
)

// A list whose items each need a code of their own cannot take new ones from an editor
function holdsCode(item, pattern, chosen) {
  return Object.entries(item.keys ?? {}).some(
    ([name, each]) =>
      isNeeded(each) &&
      metaOf(each) === 'code' &&
      !chosen(`${pattern}.${name}`, undefined)
  )
}

/**
 * `choices` answers a field's options from its pattern (see references.js); `only`, given for a
 * playcard, is the patterns of the parts to show, keeping the rest as they are.
 */
const treeOf = (kind, form, { choices, only } = {}) =>
  tree(
    kind,
    describe(kind),
    form,
    '',
    '',
    choices,
    only &&
      ((pattern) =>
        pattern === '' ||
        only.some(
          (each) =>
            pattern === each ||
            pattern.startsWith(`${each}.`) ||
            pattern.startsWith(`${each}[`) ||
            each.startsWith(`${pattern}.`)
        ))
  )

// --- Data to values and back -------------------------------------------------------------------

const isBlank = (value) =>
  value === undefined ||
  value === null ||
  (typeof value === 'string' && value.trim() === '')

/** An entry's data as its form's values. */
export function toForm(kind, data) {
  const form = structuredClone(data)
  const visit = (node) => {
    if (node.type === 'prose' && Array.isArray(node.value)) {
      setPath(form, node.path, blocksToMarkdown(node.value))
    }
    node.parts?.forEach(([, part]) => visit(part))
    node.items?.forEach(visit)
  }
  visit(treeOf(kind, data))
  return form
}

/**
 * A form's values as the entry's data, with every problem: `{ data, problems }`, each problem
 * `{ field, message }`. Blank optional parts and blank list items are left out.
 */
export function fromForm(kind, form, options) {
  const problems = []
  const data = valueOf(treeOf(kind, form, options), problems)
  return { data: data ?? {}, problems }
}

function valueOf(node, problems) {
  const { type, path, needed, value } = node
  const label = labelFor(path)
  const say = (message, field = path) => problems.push({ field, message })

  switch (type) {
    case 'fixed':
      return value

    case 'text':
      if (isBlank(value)) {
        if (needed) say(`Enter ${lower(label)}`)
        return undefined
      }
      if (value.length > limits.text) {
        say(`${label} must be ${limits.text} characters or fewer`)
      }
      return value

    case 'description':
      if (value === '') return ''
      if (isBlank(value)) {
        if (needed) {
          say('Describe the image, or say that it is only decoration')
        }
        return undefined
      }
      return value

    case 'prose': {
      if (isBlank(value)) {
        if (needed) say(`Enter ${lower(label)}`)
        return undefined
      }
      if (value.length > limits.prose) {
        say(`${label} must be ${limits.prose} characters or fewer`)
        return undefined
      }
      const converted = markdownToBlocks(value, { trusted: true })
      converted.problems.forEach((message) => say(`${label}: ${message}`))
      return converted.blocks
    }

    case 'number': {
      if (isBlank(value)) {
        if (needed) say(`Enter ${lower(label)}`)
        return undefined
      }
      const number = Number(value)
      if (!Number.isFinite(number)) {
        say(`${label} must be a number, such as 2 or 2.5`)
        return undefined
      }
      return number
    }

    case 'yesno':
      return needed ? Boolean(value) : value

    case 'choice':
      if (isBlank(value)) {
        if (needed) say(`Choose ${lower(label)}`)
        return undefined
      }
      // Whether it is still there is for the checks between entries (references.js), which let
      // stay what was already wrong
      return value

    case 'media':
      if (isBlank(value)) {
        if (needed) say(`Upload a file for ${lower(label)}`)
        return undefined
      }
      return value

    case 'object': {
      if (value === undefined && !needed && path) return undefined
      // An optional part left wholly blank is left out, and so are its problems
      const own = []
      const made = Object.fromEntries(
        node.parts
          .map(([name, part]) => [name, valueOf(part, own)])
          .filter(([, each]) => each !== undefined)
      )
      if (!needed && path && isEmpty(node)) return undefined
      problems.push(...own)
      return made
    }

    case 'list': {
      if (value === undefined && !needed) return undefined
      const made = node.items
        .filter((item) => !isEmpty(item))
        .map((item) => valueOf(item, problems))
        .filter((each) => each !== undefined)
      if (made.length < node.least) {
        if (!needed && made.length === 0) return undefined
        say(`${label} needs at least ${node.least === 1 ? 'one' : node.least}`)
      }
      return made
    }

    default:
      throw new Error(`Unknown part ${type}`)
  }
}

const lower = (label) =>
  /^[A-Z][a-z]/.test(label)
    ? label.charAt(0).toLowerCase() + label.slice(1)
    : label

/** Whether nothing in a part has been filled in. */
function isEmpty(node) {
  switch (node.type) {
    case 'object':
      return node.parts.every(([, part]) => isEmpty(part))
    case 'list':
      return node.items.every(isEmpty)
    case 'yesno':
      return !node.value
    case 'description':
      return isBlank(node.value)
    default:
      return isBlank(node.value)
  }
}

// --- The fields a page draws -------------------------------------------------------------------

const hints = {
  prose:
    'Leave a line between paragraphs. Use **two stars** around bold words, and [words](/address) for a link.',
  number: undefined
}

/**
 * The fields an admin page draws, in order. Each has its `type`, `path` and `label`; a field also
 * its `value`, whether it is `needed`, its `limit` and its `options`; a group its `fields`; and a
 * list its `items`, each `{ path, label, fields, canRemove }`, and whether it `canAdd`.
 */
export function formFields(kind, form, options) {
  const root = treeOf(kind, form, options)
  return root.parts.flatMap(([, part]) => drawn(part))
}

// What was chosen stays a choice even if it has gone, so sending the form does not change it
function optionsShown({ options, value }) {
  const shown = options.map((option) => ({
    value: String(option.value),
    text: option.text
  }))
  return isBlank(value) || options.some((option) => option.value === value)
    ? shown
    : [...shown, { value: String(value), text: `${value} (not in the pack)` }]
}

function drawn(node, label = labelFor(node.path)) {
  const { type, path, needed, value } = node
  switch (type) {
    case 'fixed':
      return []
    case 'object': {
      const fields = node.parts.flatMap(([, part]) => drawn(part))
      return fields.length
        ? [
            {
              type: 'group',
              path,
              label,
              needed,
              // A list's own items have their own button
              canClear: !needed && !path.endsWith(']') && !isEmpty(node),
              fields
            }
          ]
        : []
    }
    case 'list': {
      const one = singular(label)
      const items = node.items.map((item, index) => {
        const name = `${one} ${index + 1}`
        const fields = drawn(item, name)
        return {
          path: item.path,
          label: name,
          // An item that is a group is drawn as the item itself
          fields: fields[0]?.type === 'group' ? fields[0].fields : fields,
          canRemove: !node.fixedLength && !node.keeps(item.value),
          canMove: !node.fixedLength
        }
      })
      if (node.fixedLength && items.every(({ fields }) => !fields.length)) {
        return []
      }
      return [
        {
          type: 'list',
          path,
          label,
          needed,
          one,
          items,
          canAdd: !node.fixedLength && items.length < limits.items
        }
      ]
    }
    default: {
      const text = typeof value === 'string' ? value : (value ?? '')
      return [
        {
          type,
          path,
          label,
          needed,
          value: type === 'yesno' ? Boolean(value) : String(text),
          ...(hints[type] && { hint: hints[type] }),
          ...(limits[type] && { limit: limits[type] }),
          ...(type === 'text' && {
            long: String(text).length > 80 || String(text).includes('\n')
          }),
          ...(type === 'choice' && {
            options: optionsShown(node)
          }),
          ...(type === 'media' && {
            accepts: node.accepts,
            canClear: !needed && !isBlank(value)
          }),
          ...(type === 'description' && { decoration: value === '' }),
          ...(type === 'prose' && { markers: markersIn(String(text)) })
        }
      ]
    }
  }
}

// --- What a page sends -------------------------------------------------------------------------

const lines = (value) => value.replaceAll('\r\n', '\n')

/**
 * The form's values with what a page sent, by path. Only fields the page showed are taken. A field
 * sent unchanged stays exactly as it was. A tick box is not sent when it is empty, so a missing
 * one is no; a file is changed by uploading, never by typing.
 */
export function applyValues(kind, form, sent, options) {
  const changed = structuredClone(form)
  const visit = (node) => {
    const { type, path, value } = node
    node.parts?.forEach(([, part]) => visit(part))
    node.items?.forEach(visit)
    if (['object', 'list', 'fixed', 'media'].includes(type)) return

    if (type === 'yesno') {
      const yes = sent[path] === 'yes'
      if (yes !== Boolean(value)) put(changed, path, yes)
      return
    }
    if (typeof sent[path] !== 'string') return
    const typed = lines(sent[path])

    if (type === 'description') {
      const decoration = sent[`${path}#decoration`] === 'yes'
      put(
        changed,
        path,
        typed.trim() ? kept(typed, value) : decoration ? '' : null
      )
    } else if (type === 'choice') {
      if (typed === String(value ?? '')) return
      const option = node.options.find((each) => String(each.value) === typed)
      if (option) put(changed, path, option.value)
      else if (typed === '') put(changed, path, undefined)
    } else if (type === 'number') {
      if (typed.trim() !== String(value ?? '')) {
        const number = Number(typed)
        put(
          changed,
          path,
          typed.trim() === ''
            ? undefined
            : Number.isFinite(number)
              ? number
              : typed.trim()
        )
      }
    } else if (typed !== (value ?? '')) {
      put(changed, path, typed.trim() === '' ? undefined : typed.trim())
    }
  }
  visit(treeOf(kind, form, options))
  return changed
}

const kept = (typed, value) => (typed === value ? value : typed.trim())

// Sets a field, making the optional parts above it if they are not there yet
function put(form, path, value) {
  const parents = path.split('.').slice(0, -1)
  let at = ''
  for (const parent of parents) {
    at = at ? `${at}.${parent}` : parent
    if (getPath(form, at) === undefined || getPath(form, at) === null) {
      if (value === undefined || value === null || value === false) return
      setPath(form, at, {})
    }
  }
  // A blank in a list keeps its place, so the items after it keep theirs
  setPath(form, path, value === undefined && path.endsWith(']') ? '' : value)
}

/** An action a form does not offer. */
export class ActionRefused extends Error {}

/**
 * The form's values after a list's button: `add` to the list at `path`, `remove`, or move `up` or
 * `down`, the item at `path`; or `clear` the optional file or
 * part at `path`.
 */
export function applyAction(kind, form, { type, path }, options) {
  const changed = structuredClone(form)
  const root = treeOf(kind, changed, options)

  if (type === 'clear') {
    const node = findNode(root, path)
    if (!['media', 'object'].includes(node?.type) || node.needed) {
      throw new ActionRefused('This part is needed')
    }
    setPath(changed, path, undefined)
    return changed
  }

  const listPath = type === 'add' ? path : path.replace(/\[\d+\]$/, '')
  const list = findNode(root, listPath)
  if (list?.type !== 'list' || list.fixedLength) {
    throw new ActionRefused('This list cannot be changed here')
  }
  if (type === 'add') {
    if (list.items.length >= limits.items) {
      throw new ActionRefused(`A list holds up to ${limits.items}`)
    }
    const blank = list.item.type === 'object' ? {} : ''
    put(changed, listPath, [...(getPath(changed, listPath) ?? []), blank])
    return changed
  }

  const index = Number(path.match(/\[(\d+)\]$/)?.[1])
  const items = [...(getPath(changed, listPath) ?? [])]
  if (!(index < items.length)) {
    throw new ActionRefused('There is no such item')
  }
  if (type === 'remove') {
    if (list.keeps(items[index])) {
      throw new ActionRefused(
        'This is a card’s place in the area. Hide the card, or move it from its own page, to take it away'
      )
    }
    items.splice(index, 1)
  } else {
    const to = type === 'up' ? index - 1 : index + 1
    if (to >= 0 && to < items.length) {
      ;[items[index], items[to]] = [items[to], items[index]]
    }
  }
  setPath(changed, listPath, items)
  return changed
}

/**
 * What a file at `target` may be, as extensions: `{ path }` is a file field, and
 * `{ path, index, part }` the video at `index` in some prose, or its `poster` or `captions`.
 */
export function acceptsAt(kind, form, target, options) {
  const node = findNode(treeOf(kind, form, options), target.path)
  if (node?.type === 'media' && target.part === undefined) return node.accepts
  if (node?.type === 'prose' && target.part !== undefined) {
    return {
      media: ['mp4'],
      poster: ['png', 'jpg', 'jpeg', 'webp'],
      captions: ['vtt']
    }[target.part]
  }
  throw new ActionRefused('A file cannot be put here')
}

/** The form's values with a file, `{ path, width, height }`, at a target as above. */
export function applyFile(kind, form, target, file, options) {
  acceptsAt(kind, form, target, options)
  const changed = structuredClone(form)
  if (target.part !== undefined) {
    const prose = getPath(changed, target.path) ?? ''
    put(
      changed,
      target.path,
      withVideo(prose, target.index, target.part, file.path)
    )
    return changed
  }
  put(changed, target.path, file.path)
  // Where the page reserves the image's space, its size goes with it
  const beside = target.path.replace(/[^.]+$/, '')
  const sized = tree(kind, describe(kind), changed, '', '')
  for (const name of ['width', 'height']) {
    if (findNode(sized, `${beside}${name}`) && file[name]) {
      put(changed, `${beside}${name}`, file[name])
    }
  }
  return changed
}

function findNode(node, path) {
  if (node.path === path && path !== '') return node
  const below = [
    ...(node.parts ?? []).map(([, part]) => part),
    ...(node.items ?? [])
  ]
  for (const each of below) {
    const found = findNode(each, path)
    if (found) return found
  }
  return undefined
}

/** One field of a form, by its path. */
export const fieldAt = (kind, form, path, options) =>
  findNode(treeOf(kind, form, options), path)

// --- Markers and differences ---------------------------------------------------------------------

const videoMarker = /^\[\[video:\s*([^\]|]+?)\s*(\|[^\]]*)?\]\]$/gm

/** What the markers in some Markdown place, in plain words, for the hint under its box. */
export function markersIn(markdown) {
  const found = []
  for (const [marker, name] of markdown.matchAll(
    /^\[\[(break|flow|video|diagram)[^\]]*\]\]$/gm
  )) {
    found.push({
      marker,
      means: {
        break: 'a pause between two parts',
        flow: 'draws the list below it as steps',
        video: 'shows a video here',
        diagram: 'shows a diagram here'
      }[name]
    })
  }
  for (const [marker] of markdown.matchAll(/\{\{\s*\w+\s*\}\}/g)) {
    found.push({ marker, means: 'the page works this out, such as a number' })
  }
  return found.filter(
    ({ marker }, index) =>
      found.findIndex((each) => each.marker === marker) === index
  )
}

/** The videos in some Markdown, in order: `[{ media, poster, captions }]`. */
export function videosIn(markdown) {
  return [...markdown.matchAll(videoMarker)].map(([, media, rest = '']) => ({
    media,
    ...Object.fromEntries(
      [
        ...rest.matchAll(/\|\s*(poster|captions):\s*([^|\]]+?)\s*(?=\||$)/g)
      ].map(([, name, path]) => [name, path])
    )
  }))
}

/** The Markdown with one part of its video at `index` changed, or a new video at its end. */
export function withVideo(markdown, index, part, path) {
  const videos = videosIn(markdown)
  const write = ({ media, poster, captions }) =>
    `[[video: ${[media, poster && `poster: ${poster}`, captions && `captions: ${captions}`].filter(Boolean).join(' | ')}]]`
  if (index >= videos.length) {
    if (part !== 'media') {
      throw new ActionRefused('Add the video before its captions or its still')
    }
    return `${markdown.trimEnd()}\n\n${write({ media: path })}`.trimStart()
  }
  let at = 0
  return markdown.replace(videoMarker, (found) => {
    const video = videos[at]
    at += 1
    return at - 1 === index ? write({ ...video, [part]: path }) : found
  })
}

/** Every field shown, as plain text by its path, for showing what a change did. */
export function flatten(kind, data, options) {
  const found = new Map()
  const visit = (node, trail) => {
    if (node.type === 'fixed') return
    const label = [...trail, ...(node.path ? [labelFor(node.path)] : [])]
    if (node.parts) {
      node.parts.forEach(([, part]) => visit(part, label))
      return
    }
    if (node.items) {
      node.items.forEach((item, index) =>
        visit(item, [...trail, `${singular(labelFor(node.path))} ${index + 1}`])
      )
      return
    }
    if (isBlank(node.value) && node.value !== '') return
    const last = node.path.endsWith(']') ? trail : label
    found.set(node.path, {
      label: last.filter((each, index) => each !== last[index - 1]).join(', '),
      text: plain(node)
    })
  }
  visit(treeOf(kind, toForm(kind, data), options), [])
  return found
}

function plain({ type, value, options }) {
  if (type === 'yesno') return value ? 'Yes' : 'No'
  if (type === 'description' && value === '') return 'Only decoration'
  if (type === 'choice') {
    return options.find((each) => each.value === value)?.text ?? String(value)
  }
  return String(value)
}

/** What differs between two states of an entry, field by field: `[{ label, before, after }]`. */
export function differences(kind, before, after, options) {
  const was = before ? flatten(kind, before, options) : new Map()
  const is = after ? flatten(kind, after, options) : new Map()
  return [...new Set([...was.keys(), ...is.keys()])]
    .filter((path) => was.get(path)?.text !== is.get(path)?.text)
    .map((path) => ({
      label: (is.get(path) ?? was.get(path)).label,
      before: was.get(path)?.text ?? null,
      after: is.get(path)?.text ?? null
    }))
}
