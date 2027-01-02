import { cardFields, getAt } from './card-fields.js'

/**
 * Finding ideas among the published cards (spec 005 research R3, R7): the words of a card, which
 * cards a search and the filters' choices find, in what order, and how many each choice would find.
 */

/** The filters, in the order the page shows them. */
export const filterNames = ['group', 'theme', 'mission', 'status']

/** The choice that finds the ideas with no value for a filter. No value's key may be this. */
export const noValue = 'none'

// Parts of a block that place or style something, rather than words people read
const notWords = new Set([
  'type',
  'link',
  'style',
  'name',
  'media',
  'poster',
  'captions'
])

/** Text as words to compare: lower case, without accents, apostrophes or punctuation. */
export function wordsOf(text) {
  return (
    text
      .normalize('NFKD')
      .replace(/[\p{M}'’]/gu, '')
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? []
  )
}

/** The words of a card's sections: what its experiment holds in the fields the form edits. */
export function cardText(data) {
  const found = []
  const walk = (value) => {
    if (typeof value === 'string') {
      found.push(value)
    } else if (Array.isArray(value)) {
      value.forEach(walk)
    } else if (value && typeof value === 'object') {
      for (const [key, each] of Object.entries(value)) {
        if (!notWords.has(key)) walk(each)
      }
    }
  }
  for (const { path } of cardFields) {
    walk(getAt(data, path))
  }
  return found.join(' ')
}

/** Whether every word typed is the start of a word of the text. */
function hasAll(text, typed) {
  // A space before each word, so a word typed is only found where one starts
  const searched = ` ${wordsOf(text).join(' ')}`
  return typed.every((word) => searched.includes(` ${word}`))
}

const matches = (idea, filter, chosen) =>
  chosen.length === 0 ||
  (idea.values[filter].length === 0
    ? chosen.includes(noValue)
    : idea.values[filter].some((key) => chosen.includes(key)))

/**
 * @param {object} options
 * @param {{ number: number, title: string, text: string, values: Record<string, string[]> }[]} options.ideas
 *   every published card, `values` being the keys in use it has for each filter
 * @param {Record<string, { key: string, name: string }[]>} options.lists the values in use, in order
 * @param {string} options.q the search typed
 * @param {Record<string, string[]>} options.choices the keys chosen for each filter
 */
export function searchIdeas({ ideas, lists, q = '', choices = {} }) {
  const typed = wordsOf(q)
  const found = ideas
    .map((idea) => ({ idea, inTitle: hasAll(idea.title, typed) }))
    .filter(({ idea, inTitle }) => inTitle || hasAll(idea.text, typed))
    .sort((a, b) => b.inTitle - a.inTitle || a.idea.number - b.idea.number)
    .map(({ idea }) => idea)

  // A filter no card has a value for is not offered, unless a value of it is asked for
  let ignored = 0
  const chosen = {}
  const offered = filterNames.filter((filter) => {
    const keys = new Set(lists[filter].map(({ key }) => key))
    const asked = [...new Set(choices[filter] ?? [])]
    const known = asked.filter((key) => keys.has(key))
    const isOffered =
      known.length > 0 || ideas.some(({ values }) => values[filter].length > 0)
    chosen[filter] =
      isOffered && asked.includes(noValue) ? [...known, noValue] : known
    ignored += asked.length - chosen[filter].length
    return isOffered
  })

  const matchingAll = (filters) =>
    found.filter((idea) =>
      filters.every((filter) => matches(idea, filter, chosen[filter]))
    )

  return {
    total: ideas.length,
    ideas: matchingAll(offered),
    filters: offered.map((filter) => {
      // What choosing a value would find, given the search and the other filters
      const others = matchingAll(offered.filter((each) => each !== filter))
      const isChosen = (key) => chosen[filter].includes(key)
      const withNone = ideas.some(({ values }) => values[filter].length === 0)
      return {
        filter,
        values: lists[filter]
          .filter(
            ({ key }) =>
              isChosen(key) ||
              ideas.some(({ values }) => values[filter].includes(key))
          )
          .map(({ key, name }) => ({
            key,
            name,
            count: others.filter(({ values }) => values[filter].includes(key))
              .length,
            chosen: isChosen(key)
          })),
        ...((withNone || isChosen(noValue)) && {
          none: {
            count: others.filter(({ values }) => values[filter].length === 0)
              .length,
            chosen: isChosen(noValue)
          }
        })
      }
    }),
    ignored
  }
}
