import { readFile } from 'node:fs/promises'

import { cardText, filterNames, searchIdeas, wordsOf } from './idea-search.js'

// Made-up ideas and values only
const idea = (number, title, values = {}, text = '') => ({
  number,
  title,
  text: `${title} ${text}`,
  values: { group: [], theme: [], mission: [], status: [], ...values }
})
const ideas = [
  idea(3, 'Hedges', { theme: ['a', 'b'], mission: ['m1', 'm2'] }, 'AI helps'),
  idea(1, 'Ponds', { theme: ['a'], status: ['new'] }, 'We maintain hedges'),
  idea(2, 'Rivers', { mission: ['m2'], status: ['new'] }, 'Defra’s café')
]
const list = (...keys) => keys.map((key) => ({ key, name: `Name ${key}` }))
const lists = {
  group: list('g'),
  theme: list('b', 'a', 'unused'),
  mission: list('m1', 'm2'),
  status: list('new', 'done')
}
const search = (q, choices) => searchIdeas({ ideas, lists, q, choices })
const numbers = (result) => result.ideas.map(({ number }) => number)
const filterOf = (result, filter) =>
  result.filters.find((each) => each.filter === filter)

describe('#wordsOf', () => {
  test.each([
    ['Defra’s Café, 2nd "go"', ['defras', 'cafe', '2nd', 'go']],
    ['  —!? ', []]
  ])('%s', (text, words) => {
    expect(wordsOf(text)).toEqual(words)
  })
})

describe('#cardText', () => {
  test('holds the words of the sections, and no addresses or types', async () => {
    const { items } = JSON.parse(
      await readFile(
        new URL('../fixtures/content/items.json', import.meta.url),
        'utf8'
      )
    )
    const { data } = items.find(({ key }) => key === 'made-up-plain')
    const text = cardText({
      ...data,
      theIdea: [
        {
          type: 'paragraph',
          content: [
            { text: 'Before ' },
            { link: 'https://example.com/hidden', content: [{ text: 'seen' }] }
          ]
        }
      ]
    })

    expect(text).toContain(data.title)
    expect(text).toContain(data.roleNote)
    expect(text).toContain(data.value.who)
    expect(text).toContain('seen')
    expect(text).not.toMatch(/example\.com|paragraph|media\//)
  })
})

describe('#searchIdeas', () => {
  test('lists every idea in number order with no search', () => {
    const result = search()

    expect(numbers(result)).toEqual([1, 2, 3])
    expect(result).toMatchObject({ total: 3, ignored: 0 })
  })

  test.each([
    ['whatever the capitals', 'PONDS', [1]],
    ['all the words typed', 'we hedges', [1]],
    ['those in the title first', 'hedges', [3, 1]],
    ['the start of a word', 'riv', [2]],
    ['not the middle of one: "ai" is not in "maintain"', 'ai', [3]],
    ['accents and apostrophes left out', "defra's cafe", [2]],
    ['only punctuation as no search', ' ?! ', [1, 2, 3]],
    ['nothing', 'zebra', []]
  ])('finds %s', (_what, q, expected) => {
    expect(numbers(search(q))).toEqual(expected)
  })

  test.each([
    ['either value of one filter', { theme: ['a', 'b'] }, [1, 3]],
    ['both filters', { theme: ['a'], mission: ['m2'] }, [3]],
    ['a second mission', { mission: ['m2'] }, [2, 3]],
    ['those with no value', { status: ['none'] }, [3]],
    ['no value or a value', { theme: ['none', 'b'] }, [2, 3]],
    ['none, for a value no card has', { status: ['done'] }, []]
  ])('filters by %s', (_what, choices, expected) => {
    expect(numbers(search('', choices))).toEqual(expected)
  })

  // SC-003: each pair of values against the cards' own values
  test('agrees with the cards’ values for every pair of values', () => {
    const pairs = filterNames.flatMap((first) =>
      filterNames
        .filter((second) => second > first)
        .flatMap((second) =>
          lists[first].flatMap(({ key: a }) =>
            lists[second].map(({ key: b }) => [first, a, second, b])
          )
        )
    )
    for (const [first, a, second, b] of pairs) {
      const byHand = ideas
        .filter(
          ({ values }) =>
            values[first].includes(a) && values[second].includes(b)
        )
        .map(({ number }) => number)
        .sort()
      expect(numbers(search('', { [first]: [a], [second]: [b] }))).toEqual(
        byHand
      )
    }
  })

  test('a search and filters are used together', () => {
    expect(numbers(search('hedges', { theme: ['b'] }))).toEqual([3])
  })

  test('offers only filters and values that cards have, in the list’s order', () => {
    const result = search()

    expect(result.filters.map(({ filter }) => filter)).toEqual([
      'theme',
      'mission',
      'status'
    ])
    expect(filterOf(result, 'theme')).toEqual({
      filter: 'theme',
      values: [
        { key: 'b', name: 'Name b', count: 1, chosen: false },
        { key: 'a', name: 'Name a', count: 2, chosen: false }
      ],
      none: { count: 1, chosen: false }
    })
  })

  test('counts what choosing a value would find, given the other filters', () => {
    const result = search('', { theme: ['b'], status: ['none'] })
    const [b, a] = filterOf(result, 'theme').values

    expect(b).toMatchObject({ chosen: true, count: 1 })
    expect(a).toMatchObject({ chosen: false, count: 1 })
    expect(filterOf(result, 'status')).toMatchObject({
      values: [{ key: 'new', count: 0 }],
      none: { count: 1, chosen: true }
    })
  })

  test('ignores choices it does not know, and says how many', () => {
    const result = search('', {
      theme: ['a', 'a', 'never-was'],
      group: ['none']
    })

    expect(numbers(result)).toEqual([1, 3])
    expect(result.ignored).toBe(2)
  })

  test('shows a value chosen that no card has', () => {
    const result = search('', { group: ['g'] })

    expect(filterOf(result, 'group').values).toEqual([
      { key: 'g', name: 'Name g', count: 0, chosen: true }
    ])
  })

  test('has no choice of none when every idea has a value', () => {
    const result = searchIdeas({ ideas: [ideas[0]], lists })

    expect(filterOf(result, 'theme').none).toBeUndefined()
  })
})
