import { labelFor } from './entry-form.js'
import { numberedKinds } from './references.js'

/**
 * How editors see each kind of content but playcards, which have a form of their own: what it is
 * called, what one is called, where it shows, and whether they can add, remove and reorder its
 * entries. In the order the admin lists them.
 */

const everywhere = '/'

/**
 * - `name`, `one`: the kind, and one of it, in plain words
 * - `pages`: the addresses of the pages that show it, besides the entry's own
 * - `open`: editors can add entries, and remove them
 * - `ordered`: pages show its entries in an order editors can change
 */
export const entryKinds = {
  page: { name: 'Page text', one: 'page' },
  pack: { name: 'Home page and menu', one: 'entry', pages: ['/'] },
  area: { name: 'Areas', one: 'area' },
  personStory: { name: 'Stories', one: 'story' },
  inspirationPerson: {
    name: 'People who inspired ideas',
    one: 'person',
    pages: ['/inspired-by', '/'],
    open: true,
    ordered: true
  },
  inspirationLane: {
    name: 'Who inspired each area',
    one: 'area’s people',
    pages: ['/inspired-by'],
    ordered: true
  },
  visionOutcome: {
    name: 'Outcomes the vision promises',
    one: 'outcome',
    pages: ['/inspired-by'],
    open: true,
    ordered: true
  },
  persona: {
    name: 'Personas',
    one: 'persona',
    pages: ['/assess/personas'],
    open: true,
    ordered: true
  },
  originalExperiment: {
    name: 'Original experiments',
    one: 'original experiment',
    pages: ['/assess', '/assess/missions', '/publication']
  },
  assessment: {
    name: 'Assessment scores',
    one: 'assessment',
    pages: ['/assess', '/assess/teams'],
    open: true
  },
  portfolioCall: {
    name: 'Assessment calls',
    one: 'call',
    pages: ['/assess'],
    open: true,
    ordered: true
  },
  makeOrBreak: {
    name: 'Make-or-break questions',
    one: 'question',
    pages: ['/publication'],
    open: true
  },
  theme: {
    name: 'Investment themes',
    one: 'theme',
    pages: ['/assess/themes'],
    open: true,
    ordered: true
  },
  transformationMission: {
    name: 'Missions',
    one: 'mission',
    pages: ['/assess/missions'],
    ordered: true
  },
  deliveryTeam: {
    name: 'Delivery teams',
    one: 'team',
    pages: ['/assess/teams'],
    ordered: true
  },
  deliveryTeamFit: {
    name: 'Best team for each idea',
    one: 'team fit',
    pages: ['/assess/teams'],
    open: true
  },
  investment: {
    name: 'How we got here: method and recommendations',
    one: 'entry',
    pages: ['/how-we-got-here', '/how-we-got-here/pipeline-check']
  },
  canvas: {
    name: 'Opportunity canvases',
    one: 'canvas',
    pages: ['/how-we-got-here', '/how-we-got-here/pipeline-check'],
    open: true,
    ordered: true
  },
  scoredItem: {
    name: 'Canvas scores',
    one: 'score',
    pages: ['/how-we-got-here'],
    open: true,
    ordered: true
  },
  setAside: {
    name: 'Ideas set aside',
    one: 'idea set aside',
    pages: ['/how-we-got-here', '/how-we-got-here/pipeline-check'],
    open: true
  },
  priorityOutcome: {
    name: 'Priority outcomes',
    one: 'outcome',
    pages: ['/how-we-got-here'],
    open: true,
    ordered: true
  },
  priorityOutcomeMap: {
    name: 'Priority outcomes of each idea',
    one: 'idea’s outcomes',
    pages: ['/publication'],
    open: true
  },
  pipelineCheck: {
    name: 'Pipeline check: wording',
    one: 'entry',
    pages: ['/how-we-got-here/pipeline-check']
  },
  pipelineInitiative: {
    name: 'Pipeline check: work already under way',
    one: 'piece of work',
    pages: ['/how-we-got-here/pipeline-check'],
    open: true,
    ordered: true
  },
  pipelineNote: {
    name: 'Pipeline check: each idea',
    one: 'note',
    pages: ['/how-we-got-here/pipeline-check'],
    open: true
  },
  capability: {
    name: 'Capabilities',
    one: 'capability',
    pages: ['/styleguide'],
    open: true,
    ordered: true
  },
  tag: {
    name: 'Tags',
    one: 'tag',
    pages: ['/assess'],
    open: true,
    ordered: true
  },
  horizon: {
    name: 'Horizons',
    one: 'horizon',
    pages: ['/assess/missions'],
    open: true,
    ordered: true
  },
  accessibilityStatement: {
    name: 'Accessibility statement: facts',
    one: 'entry',
    pages: ['/accessibility']
  },
  oldAddress: { name: 'Old addresses', one: 'old address', open: true }
}

export const entryKindNames = Object.keys(entryKinds)
export const isNumbered = (kind) => numberedKinds.includes(kind)

// Pages whose words every page of a kind shares, so the first of them shows the words
const sharedBy = {
  'area-page': 'area',
  'experiment-page': 'experiment',
  'story-page': 'personStory'
}

/** What an entry is called in lists: its own name or title, or what its key says. */
export function titleOf({ kind, key, data }, items = []) {
  if (isNumbered(kind)) {
    const number = Number(key)
    const idea =
      items.find(
        (item) => item.kind === 'experiment' && item.data.id === number
      ) ??
      items.find(
        (item) => item.kind === 'originalExperiment' && item.data.id === number
      )
    return `${key.padStart(2, '0')} ${idea?.data.title ?? 'An idea'}`
  }
  switch (kind) {
    case 'page':
      return key === 'layout' ? 'Every page: menu and footer' : labelFor(key)
    case 'pack':
      return 'Home page and menu'
    case 'investment':
      return 'Method and recommendations'
    case 'pipelineCheck':
      return 'Ratings, relations and sources'
    case 'accessibilityStatement':
      return 'Accessibility statement: facts'
    case 'oldAddress':
      return data?.from ?? key
    case 'originalExperiment':
      return `${String(data.id).padStart(2, '0')} ${data.title}`
    case 'visionOutcome':
      return data?.outcome ?? labelFor(key)
    case 'inspirationLane':
      return nameOf(items, 'area', data.area) ?? labelFor(key)
    case 'personStory': {
      const person = nameOf(items, 'inspirationPerson', data.person)
      return `${person ?? labelFor(data.person)}${data.part ? `, part ${data.part}` : ''}`
    }
    default:
      return data?.name ?? data?.title ?? data?.label ?? labelFor(key)
  }
}

const nameOf = (items, kind, key) =>
  items.find((item) => item.kind === kind && item.key === key)?.data.name

/** The addresses of the pages that show an entry, its own first. */
export function pagesOf({ kind, key, path }, items) {
  const first = (wanted) =>
    items
      .filter((item) => item.kind === wanted && item.path)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      .map((item) => item.path)
      .slice(0, 1)
  const own = path ? [path] : []
  if (kind === 'page') {
    if (path) return own
    if (sharedBy[key]) return first(sharedBy[key])
    if (key === 'assess-navigation') return ['/assess/missions']
    if (key.startsWith('diagram-')) return ['/publication']
    return [everywhere]
  }
  const known = new Set(items.map((item) => item.path).filter(Boolean))
  return [
    ...own,
    ...(entryKinds[kind].pages ?? []).filter((page) => known.has(page))
  ]
}
