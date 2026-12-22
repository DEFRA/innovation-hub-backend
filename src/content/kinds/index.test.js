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
  test('knows each kind', () => {
    expect(kindNames).toEqual([
      'page',
      'oldAddress',
      'originalExperiment',
      'capability',
      'horizon',
      'tag',
      'theme',
      'transformationMission',
      'priorityOutcomeMap'
    ])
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

  describe('the experiment kinds', () => {
    const paragraph = (text) => ({
      type: 'paragraph',
      content: [{ text }]
    })

    // A made-up original experiment with every optional part
    const originalExperiment = (data = {}) => ({
      kind: 'originalExperiment',
      key: '01-a-made-up-experiment',
      data: {
        id: 1,
        title: 'A made-up experiment',
        whatIf: 'What if this were made up?',
        proposition: 'A made-up proposition.',
        primaryTags: ['Made-up tag'],
        capabilities: ['MADE-UP'],
        horizon: 'Now -> Next',
        evidenceStatus: 'Made-up status',
        reach: 'cross-domain',
        evidenceLead: 'domain-a',
        domainExpressions: {
          defaultDomain: 'domain-a',
          expressions: {
            'domain-a': {
              evidenceState: 'evidenced',
              example: [
                paragraph('A made-up scene.'),
                { type: 'quote', blocks: [paragraph('A made-up line.')] },
                { type: 'break' },
                { type: 'diagram', name: 'a-made-up-diagram' }
              ],
              domainValue: 'Made-up value.'
            }
          }
        },
        strategy: {
          primaryMission: 'M1',
          secondaryMission: 'M2',
          rationale: 'A made-up rationale.'
        },
        value: { lenses: ['MADE-UP'], valueChain: ['One', 'Two'] },
        problemToAddress: 'A made-up problem.',
        evidenceTellsUs: 'Made-up evidence.',
        idea: 'A made-up idea.',
        hypothesis: 'A made-up hypothesis.',
        howItCouldWork: 'Made-up workings.',
        example: [paragraph('A made-up example.')],
        aiRole: 'A made-up role.',
        potentialValue: ['Made-up value'],
        smallestMeaningfulExperiment: 'A made-up first step.',
        stillNeedToLearn: ['A made-up unknown'],
        anticipateFocus: 'A made-up focus.',
        illustration: 'a-made-up-drawing',
        cardVariant: 'a',
        cardColour: 'yellow',
        exportVisibility: { internal: true, shareable: false },
        relatedExperimentIds: [2, 3],
        ...data
      }
    })

    test.each([
      ['an original experiment', originalExperiment()],
      [
        'a capability, a horizon and a tag',
        {
          kind: 'capability',
          key: 'made-up',
          order: 0,
          data: { name: 'MADE-UP' }
        }
      ],
      [
        'a theme',
        {
          kind: 'theme',
          key: 'a-made-up-theme',
          order: 0,
          data: { title: 'A made-up theme', summary: 'Made up.', ideas: [1, 2] }
        }
      ],
      [
        'a transformation mission, keyed by its code',
        {
          kind: 'transformationMission',
          key: 'm1',
          order: 0,
          data: { code: 'M1', name: 'A made-up mission', prompt: 'Made up?' }
        }
      ],
      [
        'a priority outcome map',
        {
          kind: 'priorityOutcomeMap',
          key: '7',
          data: { outcomes: ['A made-up outcome'] }
        }
      ]
    ])('accepts %s', (_, item) => {
      expect(validateItem(item)).toEqual([])
    })

    test('an original experiment needs only its required parts, and prose for its example', () => {
      const {
        whatIf,
        reach,
        evidenceLead,
        domainExpressions,
        strategy,
        value,
        anticipateFocus,
        exportVisibility,
        relatedExperimentIds,
        ...required
      } = originalExperiment().data

      expect(validateItem(originalExperiment(required))).toEqual([])
      expect(
        fieldsOf(
          validateItem(
            originalExperiment({ ...required, example: 'Plain text' })
          )
        )
      ).toEqual(['data.example'])
    })

    test('refuses an idea number that is not a whole number from 1, and a bad token', () => {
      expect(
        fieldsOf(
          validateItem(
            originalExperiment({
              id: 0,
              cardColour: 'Yellow',
              relatedExperimentIds: [1.5]
            })
          )
        )
      ).toEqual(['data.id', 'data.cardColour', 'data.relatedExperimentIds.0'])
    })

    test('refuses a theme with no ideas, and a mission whose key is not its code', () => {
      expect(
        fieldsOf(
          validateItem({
            kind: 'theme',
            key: 'empty',
            data: { title: 'Made up', summary: 'Made up.', ideas: [] }
          })
        )
      ).toEqual(['data.ideas'])
      expect(
        validateItem({
          kind: 'transformationMission',
          key: 'm2',
          data: { code: 'M1', name: 'Made up', prompt: 'Made up?' }
        })
      ).toEqual([
        {
          field: 'key',
          message: '"key" must be m1 for this transformationMission'
        }
      ])
    })

    test('refuses a capability with more than a name, and a page path on any of them', () => {
      expect(
        fieldsOf(
          validateItem({
            kind: 'tag',
            key: 'made-up',
            path: '/made-up',
            data: { name: 'Made up', colour: 'red' }
          })
        )
      ).toEqual(['path', 'data.colour'])
    })
  })
})
