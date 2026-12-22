import { kindNames, validateItem } from './index.js'

const page = (overrides = {}) => ({
  kind: 'page',
  key: 'a-made-up-page',
  path: '/a-made-up-page',
  order: 0,
  data: {
    text: { heading: 'A made-up heading', steps: ['One', 'Two'] },
    prose: {
      intro: [{ type: 'paragraph', content: [{ text: 'Made-up copy.' }] }]
    },
    media: { hero: 'media/images/made up.png' }
  },
  ...overrides
})

const oldAddress = (from, to, key = from.slice(1).replaceAll('/', '-')) => ({
  kind: 'oldAddress',
  key,
  data: { from, to }
})

const fieldsOf = (problems) => problems.map(({ field }) => field)

describe('#kinds', () => {
  test('knows the page and oldAddress kinds', () => {
    expect(kindNames).toEqual(['page', 'oldAddress'])
  })

  describe('the item envelope', () => {
    test('accepts a valid page', () => {
      expect(validateItem(page())).toEqual([])
    })

    test('accepts the home page and a page without a path', () => {
      expect(validateItem(page({ path: '/' }))).toEqual([])
      expect(validateItem(page({ key: 'footer', path: undefined }))).toEqual([])
    })

    test('refuses an unknown kind', () => {
      expect(validateItem(page({ kind: 'poster' }))).toEqual([
        { field: 'kind', message: '"kind" must be a known kind of content' }
      ])
    })

    test.each([
      ['upper case', 'A-Page'],
      ['a slash', 'a/page'],
      ['a space', 'a page'],
      ['more than 100 characters', 'a'.repeat(101)],
      ['nothing', '']
    ])('refuses a key with %s', (_, key) => {
      expect(fieldsOf(validateItem(page({ key })))).toEqual(['key'])
    })

    test.each([
      ['no leading slash', 'a-page'],
      ['a trailing slash', '/a-page/'],
      ['upper case', '/A-Page'],
      ['a query', '/a-page?view=all'],
      ['two slashes', '//a-page'],
      ['a dot segment', '/a/../b']
    ])('refuses a path with %s', (_, path) => {
      expect(fieldsOf(validateItem(page({ path })))).toEqual(['path'])
    })

    test('refuses a negative or fractional order', () => {
      expect(fieldsOf(validateItem(page({ order: -1 })))).toEqual(['order'])
      expect(fieldsOf(validateItem(page({ order: 1.5 })))).toEqual(['order'])
    })

    test('refuses unknown fields and missing data', () => {
      expect(
        fieldsOf(validateItem(page({ data: undefined, extra: true })))
      ).toEqual(['data', 'extra'])
    })
  })

  describe('page', () => {
    test('refuses a page with no text, prose or media', () => {
      expect(validateItem(page({ data: {} }))[0].message).toContain(
        'must contain at least one of [text, prose, media]'
      )
    })

    test('refuses badly named pieces, empty text and bad prose', () => {
      const problems = validateItem(
        page({
          data: {
            text: { 'Not-a-name': 'Copy', empty: '' },
            prose: {
              intro: [{ type: 'paragraph', content: [{ text: '<b>Bold</b>' }] }]
            }
          }
        })
      )
      expect(fieldsOf(problems)).toEqual([
        'data.text.empty',
        'data.text.Not-a-name',
        'data.prose.intro.0.content.0.text'
      ])
    })

    test.each([
      ['outside media/', 'images/a.png'],
      ['a leading slash', '/media/a.png'],
      ['a parent segment', 'media/../secret.txt'],
      ['an empty segment', 'media//a.png'],
      ['a backslash', 'media\\a.png'],
      ['a control character', 'media/a\u0000.png'],
      ['no file', 'media/']
    ])('refuses a media path %s', (_, path) => {
      expect(
        fieldsOf(validateItem(page({ data: { media: { hero: path } } })))
      ).toEqual(['data.media.hero'])
    })
  })

  describe('oldAddress', () => {
    test('accepts an old address with the key worked out from it', () => {
      expect(
        validateItem(oldAddress('/experiment/old-name', '/experiment/new-name'))
      ).toEqual([])
    })

    test('refuses a key that does not follow from the old path', () => {
      expect(
        validateItem(
          oldAddress('/experiment/old-name', '/experiment/new', 'old')
        )
      ).toEqual([
        {
          field: 'key',
          message: '"key" must be experiment-old-name for this oldAddress'
        }
      ])
    })

    test('refuses an old address that leads to itself', () => {
      expect(validateItem(oldAddress('/a', '/a'))).toEqual([
        { field: 'data.to', message: '"data.to" must not be the same as from' }
      ])
    })

    test('refuses a path of its own, and a missing destination', () => {
      expect(
        fieldsOf(
          validateItem({
            ...oldAddress('/a', '/b'),
            path: '/a',
            data: { from: '/a' }
          })
        )
      ).toEqual(['path', 'data.to'])
    })
  })
})
