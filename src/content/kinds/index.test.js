import { kindNames, validateItem } from './index.js'
import { madeUpPage } from '#/common/test-helpers/content-package.js'

// A page with every name its shape asks for, and names besides, which a page may have
const page = (overrides = {}) => {
  const { data } = madeUpPage('about')
  return {
    kind: 'page',
    key: 'about',
    path: '/about',
    order: 0,
    data: {
      text: {
        ...data.text,
        heading: 'A made-up heading',
        steps: ['One', 'Two']
      },
      prose: {
        ...data.prose,
        intro: [{ type: 'paragraph', content: [{ text: 'Made-up copy.' }] }]
      },
      media: { hero: 'media/images/made up.png' }
    },
    ...overrides
  }
}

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
      'priorityOutcomeMap',
      'experiment',
      'area',
      'pack',
      'portfolioCall',
      'assessment',
      'makeOrBreak',
      'deliveryTeam',
      'deliveryTeamFit',
      'persona',
      'inspirationPerson',
      'inspirationLane',
      'visionOutcome',
      'personStory',
      'investment',
      'priorityOutcome',
      'canvas',
      'scoredItem',
      'setAside',
      'pipelineCheck',
      'pipelineInitiative',
      'pipelineNote',
      'accessibilityStatement'
    ])
  })

  describe('the item envelope', () => {
    test('accepts a valid page', () => {
      expect(validateItem(page())).toEqual([])
    })

    test('accepts the home page and a page without a path', () => {
      expect(validateItem(page({ path: '/' }))).toEqual([])
      expect(validateItem({ ...madeUpPage('story-page'), order: 0 })).toEqual(
        []
      )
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
                { type: 'diagram', name: 'evidence-stack' }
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
        illustration: 'media/illustrations/a-made-up-drawing.svg',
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

  describe('the curated pack kinds', () => {
    const paragraph = (text) => ({
      type: 'paragraph',
      content: [{ text }]
    })
    const prose = (text) => [paragraph(text)]
    const flow = {
      caption: 'A made-up flow',
      description: 'Made-up steps, one after another',
      steps: ['One', 'Two']
    }

    // A made-up experiment with every optional part
    const experiment = (data = {}, envelope = {}) => ({
      kind: 'experiment',
      key: 'a-made-up-experiment',
      path: '/experiment/a-made-up-experiment',
      order: 0,
      ...envelope,
      data: {
        id: 1,
        area: 'a-made-up-area',
        title: 'A made-up experiment',
        role: 'core',
        roleNote: 'Made up for the tests.',
        problem: [paragraph('A made-up problem.'), paragraph('More of it.')],
        theIdea: prose('A made-up idea.'),
        exampleStyle: 'canvas',
        example: {
          scene: prose('A made-up scene in {{currentYear}}.'),
          illustration: 'media/illustrations/made-up.svg',
          video: {
            media: 'media/assets/made-up.mp4',
            poster: 'media/assets/made-up-poster.jpg',
            captions: 'media/assets/made-up.vtt',
            placement: 'above-scene',
            narration: { label: 'A made-up demo', caption: 'Made up, 1 min.' }
          },
          variants: [
            {
              id: 2,
              label: 'Another view',
              scene: prose('Another made-up scene.'),
              illustration: 'media/illustrations/made-up.svg',
              linksTo: 3,
              diagram: flow
            }
          ],
          diagram: { ...flow, stepDetails: ['Made up.', 'Made up too.'] },
          drawing: 'inquiry-stack',
          tabsAfterDrawing: true,
          screens: 'delivery-passport',
          diagramAbove: 'evidence-stack',
          diagramBelow: 'proactive-funding',
          unframed: true
        },
        headings: { evidence: 'Made-up findings', caution: 'Made-up care' },
        printHeadings: { why: 'Made-up start', smallest: 'Made-up tests' },
        ideaCards: {
          style: 'phases',
          title: 'Made-up phases',
          cards: [{ heading: 'First', body: 'Made up.' }],
          scopes: { first: 'The experiment', later: 'Later' },
          condition: 'Go on if it works.'
        },
        smallestExperiment: {
          first: 'A made-up first step.',
          detail: prose('Made-up detail.')
        },
        value: {
          where: 'Made-up farming and trade',
          whereTags: ['farming', 'trade'],
          whereNote: 'A made-up note.',
          who: 'Made-up people.',
          what: 'Made-up things.',
          howMuch: 'A made-up amount.',
          stats: [{ figure: '42', label: 'made-up figures' }],
          points: ['A made-up point']
        },
        connectedIdeas: {
          inPack: [
            { idea: 2, title: 'Another' },
            { title: 'One with no page yet' }
          ],
          defraWork: ['Made-up work'],
          note: 'A made-up note.',
          noteOnPage: true
        },
        examples: [
          {
            id: 4,
            title: 'A made-up example',
            line: 'Made up.',
            reachFor: 'Made-up reasons.',
            limit: 'Made-up limits.',
            illustration: 'media/illustrations/made-up.svg'
          }
        ],
        examplesNote: 'A made-up note.',
        meta: { size: 'Small', standalone: true, standaloneNote: 'Made up.' },
        explore: {
          hypothesis: prose('A made-up hypothesis.'),
          howItCouldWork: prose('Made up.'),
          aiRole: prose('Made up.'),
          stillToLearn: prose('Made up.'),
          caution: prose('Made up.')
        },
        evidence: {
          who: 'Made-up people.',
          quotes: [
            { text: 'A made-up quote.', role: 'A made-up role' },
            { text: 'Unattributed.' }
          ],
          narrative: prose('Made-up evidence.'),
          gap: 'A made-up gap.',
          findings: [
            {
              title: 'Made-up findings',
              body: prose('Made up.'),
              items: [
                {
                  figure: '1 in 2',
                  text: 'made up',
                  source: 'A made-up source'
                }
              ]
            }
          ]
        },
        figure: {
          media: 'media/assets/made-up.png',
          alt: 'A made-up poster',
          caption: 'Made up.',
          width: 800,
          height: 600
        },
        questions: {
          title: 'Made-up questions',
          intro: 'Made up.',
          groups: [{ title: 'A topic', questions: ['A made-up question?'] }]
        },
        looks: ['made-up-look', 'another-made-up-look'],
        ...data
      }
    })

    const area = (data = {}) => ({
      kind: 'area',
      key: 'a-made-up-area',
      path: '/area/a-made-up-area',
      order: 0,
      data: {
        number: '01',
        name: 'A made-up area',
        template: 'themes',
        colour: 'yellow',
        eyebrow: 'Made up',
        standfirst: prose('A made-up standfirst.'),
        groups: [
          {
            name: 'A made-up group',
            note: 'Made up.',
            entries: [
              { idea: 1, title: 'A made-up entry', line: 'Made up.' },
              {
                title: 'One with no page yet',
                line: 'Made up.',
                status: { label: 'Soon', note: 'Made up.' }
              }
            ]
          }
        ],
        groupsUnnumbered: true,
        alsoShows: [9],
        loop: [{ mode: 'ASK', question: 'A made-up question?', idea: 1 }],
        looks: ['made-up-look'],
        ...data
      }
    })

    const pack = (key = 'pack') => ({
      kind: 'pack',
      key,
      data: {
        counts: { areas: 1, originals: 2 },
        navigation: [{ area: 'a-made-up-area', label: 'Made up' }],
        landing: {
          title: 'A made-up pack',
          standfirst: 'Made up.',
          sections: [
            {
              heading: 'A made-up section',
              body: prose('Made up.'),
              starts: [
                {
                  slug: 'a-made-up-experiment',
                  title: 'Made up',
                  reason: 'Made up.'
                },
                { title: 'No page yet', reason: 'Made up.' }
              ],
              closing: 'Made up.'
            }
          ],
          note: 'A made-up note.',
          voices: ['made-up-person']
        },
        merged: [{ idea: 5, title: 'A merged idea', into: 1, why: 'Made up.' }]
      }
    })

    test.each([
      ['an experiment with every part', experiment()],
      ['an area with every part', area()],
      ['the pack', pack()]
    ])('accepts %s', (_, item) => {
      expect(validateItem(item)).toEqual([])
    })

    test('an experiment and an area need only their required parts', () => {
      const {
        example: {
          scene,
          video,
          variants,
          diagram,
          drawing,
          tabsAfterDrawing,
          screens,
          diagramAbove,
          diagramBelow,
          unframed,
          ...example
        },
        headings,
        printHeadings,
        ideaCards,
        smallestExperiment: { detail, ...smallestExperiment },
        value: { where, points, ...value },
        connectedIdeas: { note, noteOnPage, ...connectedIdeas },
        examples,
        examplesNote,
        evidence: { narrative, gap, findings, ...evidence },
        figure,
        questions,
        looks: experimentLooks,
        ...required
      } = experiment().data
      const {
        groups,
        groupsUnnumbered,
        alsoShows,
        loop,
        looks,
        ...areaRequired
      } = area().data

      expect(
        validateItem(
          experiment({
            ...required,
            example,
            smallestExperiment,
            value,
            connectedIdeas,
            explore: {},
            evidence
          })
        )
      ).toEqual([])
      expect(validateItem({ ...area(), data: areaRequired })).toEqual([])
    })

    test('refuses an unknown role or template, plain text for prose, and a video that is not an MP4', () => {
      expect(
        fieldsOf(
          validateItem(
            experiment({
              role: 'made-up',
              problem: 'Plain text',
              example: {
                ...experiment().data.example,
                video: { media: 'media/assets/made-up.png' }
              }
            })
          )
        )
      ).toEqual(['data.role', 'data.problem', 'data.example.video.media'])
      expect(fieldsOf(validateItem(area({ template: 'made-up' })))).toEqual([
        'data.template'
      ])
    })

    test('refuses an unknown example style, drawing or video placement', () => {
      const { example } = experiment().data

      expect(
        fieldsOf(
          validateItem(
            experiment({
              exampleStyle: 'made-up',
              example: {
                ...example,
                drawing: 'made-up',
                video: { ...example.video, placement: 'made-up' }
              }
            })
          )
        )
      ).toEqual([
        'data.exampleStyle',
        'data.example.video.placement',
        'data.example.drawing'
      ])
    })

    test('refuses a narrated video without captions, and a flow with a line for some steps only', () => {
      const { example } = experiment().data
      const { captions, ...uncaptioned } = example.video

      expect(
        fieldsOf(
          validateItem(
            experiment({
              example: {
                ...example,
                video: uncaptioned,
                diagram: { ...flow, stepDetails: ['Only one'] }
              }
            })
          )
        )
      ).toEqual(['data.example.video', 'data.example.diagram.stepDetails'])
    })

    test('takes a smallest experiment as prose or as steps, not both', () => {
      const steps = {
        intro: ['Made up.'],
        cards: [{ heading: 'First', body: 'Made up.' }],
        condition: ['Go on if it works.', 'Then decide.']
      }
      const { smallestExperiment } = experiment().data
      const { detail, ...first } = smallestExperiment

      expect(
        validateItem(experiment({ smallestExperiment: { ...first, steps } }))
      ).toEqual([])
      expect(
        fieldsOf(
          validateItem(
            experiment({ smallestExperiment: { ...smallestExperiment, steps } })
          )
        )
      ).toEqual(['data.smallestExperiment'])
      expect(
        fieldsOf(
          validateItem(
            experiment({
              smallestExperiment: {
                ...first,
                steps: { ...steps, condition: 'Go on if it works.' }
              }
            })
          )
        )
      ).toEqual(['data.smallestExperiment.steps.condition'])
    })

    test('refuses an unknown, repeated or empty list of where tags', () => {
      const tagged = (whereTags) =>
        experiment({ value: { ...experiment().data.value, whereTags } })

      expect(fieldsOf(validateItem(tagged(['made-up'])))).toEqual([
        'data.value.whereTags.0'
      ])
      expect(fieldsOf(validateItem(tagged(['trade', 'trade'])))).toEqual([
        'data.value.whereTags.1'
      ])
      expect(fieldsOf(validateItem(tagged([])))).toEqual([
        'data.value.whereTags'
      ])
    })

    test('refuses idea cards of an unknown style, or with none', () => {
      expect(
        fieldsOf(
          validateItem(
            experiment({
              ideaCards: { style: 'made-up', title: 'Made up', cards: [] }
            })
          )
        )
      ).toEqual(['data.ideaCards.style', 'data.ideaCards.cards'])
    })

    test('refuses a look that is not a token, a repeated look, and an empty list', () => {
      expect(
        fieldsOf(validateItem(experiment({ looks: ['Made Up'] })))
      ).toEqual(['data.looks.0'])
      expect(
        fieldsOf(validateItem(area({ looks: ['made-up', 'made-up'] })))
      ).toEqual(['data.looks.1'])
      expect(fieldsOf(validateItem(area({ looks: [] })))).toEqual([
        'data.looks'
      ])
    })

    test.each(['sequencing', 'hub', 'stages', 'themes', 'wild'])(
      'accepts an area laid out as %s',
      (template) => {
        expect(validateItem(area({ template }))).toEqual([])
      }
    )

    test('refuses a pack whose landing names no voices', () => {
      const item = pack()
      item.data.landing.voices = []
      expect(fieldsOf(validateItem(item))).toEqual(['data.landing.voices'])
      delete item.data.landing.voices
      expect(fieldsOf(validateItem(item))).toEqual(['data.landing.voices'])
    })

    test("refuses an area colour that is not one of the site's", () => {
      expect(fieldsOf(validateItem(area({ colour: 'red' })))).toEqual([
        'data.colour'
      ])
    })

    test('refuses an experiment or area whose path does not follow from its key', () => {
      expect(
        validateItem(experiment({}, { path: '/experiment/another' }))
      ).toEqual([
        {
          field: 'path',
          message:
            '"path" must be /experiment/a-made-up-experiment for this experiment'
        }
      ])
      expect(validateItem({ ...area(), path: '/a-made-up-area' })).toEqual([
        {
          field: 'path',
          message: '"path" must be /area/a-made-up-area for this area'
        }
      ])
    })

    test('refuses a pack with another key, and a group with no entries', () => {
      expect(validateItem(pack('another'))).toEqual([
        { field: 'key', message: '"key" must be pack for this pack' }
      ])
      expect(
        fieldsOf(
          validateItem(
            area({ groups: [{ name: 'Empty', note: 'Made up.', entries: [] }] })
          )
        )
      ).toEqual(['data.groups.0.entries'])
    })
  })

  describe('the assessment kinds', () => {
    const scores = {
      prize: 5,
      problem: 4,
      mechanism: 3,
      learnability: 2,
      leverage: 1
    }
    const assessment = (data = {}) => ({
      kind: 'assessment',
      key: '7',
      data: {
        ...scores,
        call: 'made-up-call',
        shape: 'A made-up test',
        duration: '2–3 weeks',
        fte: 2.5,
        ...data
      }
    })

    test.each([
      ['an assessment', assessment()],
      [
        'a portfolio call',
        {
          kind: 'portfolioCall',
          key: 'made-up-call',
          order: 0,
          data: { name: 'MADE UP' }
        }
      ],
      [
        'a make-or-break question',
        {
          kind: 'makeOrBreak',
          key: '7',
          data: {
            question: 'Is it made up?',
            why: 'Made up.',
            stopIf: 'It is real.'
          }
        }
      ],
      [
        'a delivery team',
        {
          kind: 'deliveryTeam',
          key: 'made-up-team',
          order: 0,
          data: {
            name: 'MADE-UP TEAM',
            shortName: 'Made up',
            title: 'A made-up team',
            composition: 'Made-up people',
            mission: 'To be made up.',
            bestWhen: 'Things are made up.',
            boundary: 'Real things.'
          }
        }
      ],
      [
        'a delivery team fit',
        {
          kind: 'deliveryTeamFit',
          key: '7',
          data: {
            lead: 'made-up-team',
            alsoFits: ['another-team'],
            rationale: 'Made up.'
          }
        }
      ]
    ])('accepts %s', (_, item) => {
      expect(validateItem(item)).toEqual([])
    })

    test('refuses scores outside 1 to 5, a call that is not a key, and no team size', () => {
      expect(
        fieldsOf(
          validateItem(
            assessment({
              prize: 0,
              leverage: 6,
              mechanism: 3.5,
              call: 'DO FIRST',
              fte: 0
            })
          )
        )
      ).toEqual([
        'data.prize',
        'data.mechanism',
        'data.leverage',
        'data.call',
        'data.fte'
      ])
    })

    test('refuses a delivery team fit with no lead or rationale', () => {
      expect(
        fieldsOf(
          validateItem({
            kind: 'deliveryTeamFit',
            key: '7',
            data: { alsoFits: [] }
          })
        )
      ).toEqual(['data.lead', 'data.alsoFits', 'data.rationale'])
    })
  })

  describe('the people and story kinds', () => {
    const image = {
      media: 'media/stories/made-up/image.png',
      alt: 'A made-up image'
    }
    const framed = {
      ...image,
      width: 400,
      height: 300,
      crop: { x: 0, y: -10, w: 400, h: 320 }
    }

    // A made-up poster of each layout, with every optional part
    const layouts = {
      systems: {
        portrait: image,
        quotes: [{ text: 'A made-up quote.' }],
        howTheyWork: {
          title: 'How they work',
          stats: [{ figure: '3', detail: 'made-up systems' }]
        },
        tools: [
          {
            id: 'made-up-tool',
            name: 'Made-up tool',
            detail: 'Made up.',
            icon: 'media/stories/made-up/tool.svg'
          }
        ],
        cost: {
          title: 'What it costs',
          burden: 'Made-up hours.',
          stats: [{ figure: '2 days' }]
        }
      },
      steps: {
        steps: [
          { text: 'A made-up step', icon: 'monitor', tag: 'csv' },
          { text: 'Another', icon: 'chart' }
        ],
        quote: 'A made-up quote.',
        illustration: image
      },
      profile: {
        portrait: { ...image, caption: 'A made-up caption' },
        context: ['Made-up context'],
        gap: {
          finding: 'A made-up finding.',
          quote: 'Made up.',
          notes: ['A made-up note']
        },
        quote: 'A made-up quote.',
        wishlist: [{ title: 'A made-up wish', detail: 'Made up.' }]
      },
      notes: {
        portrait: {
          ...framed,
          crop: { ...framed.crop, imageTop: -5, imageHeight: 330 }
        },
        blocks: [
          {
            paragraphs: [{ text: 'Made up.', strong: true }, { text: 'More.' }],
            note: { paragraphs: ['A made-up note.'], list: ['One'] }
          }
        ],
        quote: 'A made-up quote.',
        quoteNote: { paragraphs: ['A made-up note.'] }
      },
      scene: {
        // A decorative image has an empty alt
        landscape: { ...framed, alt: '', fade: true },
        portrait: framed,
        quote: ['A made-up quote,', 'over two lines.'],
        notes: ['A made-up note'],
        lead: 'Made-up things:',
        list: ['One'],
        card: true
      },
      icons: {
        title: 'A made-up title',
        themes: [
          {
            title: 'A theme',
            detail: ['Made up.'],
            icon: 'media/stories/made-up/part-2/icon.svg'
          }
        ]
      },
      examples: {
        voice: { ...image, role: 'A made-up leader' },
        quote: 'A made-up quote.',
        title: 'Made-up examples',
        examples: {
          integration: image,
          naturalCapital: { ...image, heading: 'Made up', tags: ['A tag'] },
          scenario: {
            ...image,
            heading: 'Made up',
            list: [{ strong: 'Made', text: ' up', strongFirst: true }]
          }
        }
      }
    }

    const story = (layout, extra = {}, part) => ({
      kind: 'personStory',
      key: part ? `made-up-person-part-${part}` : 'made-up-person',
      path: part
        ? `/inspired-by/made-up-person/${part}`
        : '/inspired-by/made-up-person',
      data: {
        person: 'made-up-person',
        ...(part && { part }),
        team: 'A made-up team',
        need: 'I need to make things up.',
        layout,
        ...layouts[layout],
        ...extra
      }
    })

    test.each(Object.keys(layouts))('accepts a %s poster', (layout) => {
      expect(validateItem(story(layout))).toEqual([])
    })

    test('accepts a later part at its own path, and refuses a path that does not follow', () => {
      expect(validateItem(story('icons', {}, 2))).toEqual([])
      expect(
        validateItem({
          ...story('icons', {}, 2),
          path: '/inspired-by/made-up-person'
        })
      ).toEqual([
        {
          field: 'path',
          message:
            '"path" must be /inspired-by/made-up-person/2 for this personStory'
        }
      ])
    })

    test('accepts the artwork a poster draws, by name, and refuses a name that is not a field name', () => {
      const artwork = {
        portraitGlow: 'media/stories/made-up-person/portrait-glow.svg',
        tableGroup1: 'media/stories/made-up-person/table/group-1.svg'
      }
      expect(validateItem(story('steps', { artwork }))).toEqual([])
      expect(
        fieldsOf(
          validateItem(
            story('steps', {
              artwork: { 'portrait-glow': artwork.portraitGlow }
            })
          )
        )
      ).toEqual(['data.artwork.portrait-glow'])
    })

    test("refuses an unknown layout, and another layout's fields", () => {
      expect(fieldsOf(validateItem(story('poster')))).toEqual(['data.layout'])
      expect(
        fieldsOf(
          validateItem(story('steps', { wishlist: layouts.profile.wishlist }))
        )
      ).toEqual(['data.wishlist'])
      const { quote, ...withoutQuote } = layouts.steps
      expect(
        fieldsOf(
          validateItem({
            ...story('steps'),
            data: { person: 'made-up-person', layout: 'steps', ...withoutQuote }
          })
        )
      ).toEqual(['data.quote'])
    })

    test.each([
      [
        'a persona',
        {
          kind: 'persona',
          key: 'made-up-person',
          order: 0,
          data: {
            name: 'Made-up person',
            descriptor: 'Made up',
            group: 'Made-up group',
            question: 'Is this made up?',
            image: 'media/personas/made-up.png',
            matches: [
              { idea: 1, fit: 'answers', basis: 'pack', note: 'Made up.' }
            ]
          }
        }
      ],
      [
        'a person who inspired ideas',
        {
          kind: 'inspirationPerson',
          key: 'made-up-person',
          order: 0,
          data: {
            name: 'Made-up person',
            role: 'A made-up role',
            portrait: 'media/personas/made-up.png',
            question: 'Is this made up?',
            link: '/inspired-by/made-up-person'
          }
        }
      ],
      [
        'an inspiration lane',
        {
          kind: 'inspirationLane',
          key: 'made-up-area',
          order: 0,
          data: {
            area: 'made-up-area',
            title: 'A made-up lane',
            theme: 'Made up',
            spark: 'A made-up spark.',
            people: [
              { person: 'made-up-person', link: 'inspired' },
              { person: 'another-made-up-person', link: 'tied', below: true }
            ],
            ideas: [1, 2],
            branchFrom: 'another-area',
            map: { x: 30, width: 220, lines: ['A made-up', 'lane'] }
          }
        }
      ],
      [
        'a vision outcome',
        {
          kind: 'visionOutcome',
          key: 'made-up-outcome',
          order: 0,
          data: { outcome: 'A made-up outcome', people: ['made-up-person'] }
        }
      ]
    ])('accepts %s', (_, item) => {
      expect(validateItem(item)).toEqual([])
    })

    test('refuses a persona match that is neither answers nor helps, and a lane with nobody in it or no place on the map', () => {
      expect(
        fieldsOf(
          validateItem({
            kind: 'persona',
            key: 'made-up-person',
            data: {
              name: 'Made-up person',
              descriptor: 'Made up',
              group: 'Made up',
              question: 'Made up?',
              image: '/personas/made-up.png',
              matches: [
                { idea: 1, fit: 'maybe', basis: 'pack', note: 'Made up.' }
              ]
            }
          })
        )
      ).toEqual(['data.image', 'data.matches.0.fit'])
      expect(
        fieldsOf(
          validateItem({
            kind: 'inspirationLane',
            key: 'made-up-area',
            data: {
              area: 'made-up-area',
              theme: 'Made up',
              spark: 'Made up.',
              people: [],
              ideas: []
            }
          })
        )
      ).toEqual(['data.people', 'data.map'])
    })
  })

  describe('the investment kinds', () => {
    const investment = (data = {}) => ({
      kind: 'investment',
      key: 'investment',
      data: {
        status: {
          workshopDate: '2026-01-02',
          workshopLabel: 'A made-up workshop',
          teamShapeMeeting: 'A made-up meeting',
          lastUpdated: '2026-01-03'
        },
        chapters: [
          {
            id: 'why',
            number: '01',
            title: 'Why',
            short: 'Why',
            takeaway: 'Made up.'
          },
          { id: 'how', number: '02', title: 'How', short: 'How' }
        ],
        whatIsAnIip: ['Made up.'],
        socialValueNote: 'Made up.',
        modernisationDrivers: ['Made up.', 'More made up.'],
        criteria: [
          {
            key: 's',
            letter: 'S',
            name: 'A made-up criterion',
            axis: 'Impact',
            question: 'Is it made up?',
            scale: [
              { score: 3, text: 'Very' },
              { score: 1, text: 'Barely' }
            ],
            lookFor: 'Made-up things.'
          }
        ],
        criteriaAgreement: 'Made up.',
        screeningChecks: [
          {
            question: 'Made up?',
            detail: 'Made up.',
            setAsideIf: 'Yes',
            then: 'Set it aside.'
          }
        ],
        consolidateStep: 'Made up.',
        setAsideReasons: [
          { key: 'not-now', name: 'Not now', explainer: 'Made up.' }
        ],
        quadrants: {
          'quick-win': {
            name: 'Quick win',
            position: 'Top left',
            action: 'Do it.'
          }
        },
        scoringNotes: ['Made up.'],
        recommendations: [
          {
            key: 'start',
            name: 'Start',
            summary: 'Made up.',
            items: [{ scored: 'made-up-canvas', why: 'Made up.' }]
          }
        ],
        farmingCheck: 'Made up.',
        ...data
      }
    })

    test.each([
      ['the investment page', investment()],
      [
        'a priority outcome',
        {
          kind: 'priorityOutcome',
          key: 'made-up',
          order: 0,
          data: { name: 'Made up', text: 'Made up.' }
        }
      ],
      [
        'a canvas',
        {
          kind: 'canvas',
          key: 'made-up-canvas',
          order: 0,
          data: {
            name: 'A made-up canvas',
            ideas: [1, 2],
            combinedBecause: 'Made up.',
            value: 'Made up.',
            idea: 'Made up.',
            scope: 'Made up.',
            constraints: 'Made up.',
            draft: true,
            sessionNotes: ['A made-up note'],
            colour: 'green'
          }
        }
      ],
      [
        'a scored item',
        {
          kind: 'scoredItem',
          key: 'made-up-canvas',
          order: 0,
          data: {
            canvas: 'made-up-canvas',
            label: 'Made up',
            version: 'v2',
            ideas: [1],
            rowNote: 'Made up.',
            scores: { s: 3, e: 2.5, r: 1, d: 2 },
            marker: '1',
            placedBy: { quadrant: 'fill-in', reason: 'Made up.' },
            team: {
              people: '3 to 4',
              roles: ['A made-up role'],
              defra: 'A made-up sponsor'
            }
          }
        }
      ],
      [
        'a set-aside idea',
        {
          kind: 'setAside',
          key: '7',
          data: { reason: 'not-now', note: 'Made up.' }
        }
      ],
      [
        'the pipeline check',
        {
          kind: 'pipelineCheck',
          key: 'pipeline-check',
          data: {
            ratings: { clear: { label: 'Clear', hint: 'Made up.' } },
            relations: { related: 'Related to' },
            sources: {
              checkedOn: '2026-01-04',
              sources: ['A made-up source'],
              caveat: 'Made up.'
            }
          }
        }
      ],
      [
        'a pipeline initiative',
        {
          kind: 'pipelineInitiative',
          key: 'made-up-work',
          data: { title: 'Made up', stage: 'Next', detail: 'Made up.' }
        }
      ],
      [
        'a pipeline note',
        {
          kind: 'pipelineNote',
          key: '7',
          data: {
            rating: 'check',
            summary: 'Made up.',
            work: [{ initiative: 'made-up-work', relation: 'related' }],
            next: 'Made up.'
          }
        }
      ]
    ])('accepts %s', (_, item) => {
      expect(validateItem(item)).toEqual([])
    })

    test('refuses a date that is not a date, and scores outside 1 to 3', () => {
      expect(
        fieldsOf(
          validateItem(
            investment({
              status: {
                ...investment().data.status,
                lastUpdated: '18 December'
              }
            })
          )
        )
      ).toEqual(['data.status.lastUpdated'])
      expect(
        fieldsOf(
          validateItem({
            kind: 'scoredItem',
            key: 'made-up',
            data: {
              canvas: 'made-up',
              label: 'Made up',
              scores: { s: 4, d: 0 }
            }
          })
        )
      ).toEqual(['data.scores.s', 'data.scores.d'])
    })

    test("refuses a canvas colour that is not one of the site's", () => {
      expect(
        fieldsOf(
          validateItem({
            kind: 'canvas',
            key: 'made-up-canvas',
            order: 0,
            data: {
              name: 'A made-up canvas',
              ideas: [1],
              combinedBecause: 'Made up.',
              value: 'Made up.',
              idea: 'Made up.',
              scope: 'Made up.',
              constraints: 'Made up.',
              colour: 'forest'
            }
          })
        )
      ).toEqual(['data.colour'])
    })

    test('refuses an investment or pipeline check with another key', () => {
      expect(validateItem({ ...investment(), key: 'another' })).toEqual([
        {
          field: 'key',
          message: '"key" must be investment for this investment'
        }
      ])
    })
  })

  describe('accessibilityStatement', () => {
    const statement = (data = {}) => ({
      kind: 'accessibilityStatement',
      key: 'accessibility-statement',
      data: {
        siteName: 'A made-up site',
        siteUrl: 'https://made-up.example.com',
        organisation: 'A made-up organisation',
        contactEmail: 'made-up@example.com',
        responseDays: '5 working days',
        compliance: 'partial',
        preparedOn: '1 January 2026',
        lastReviewedOn: '2 January 2026',
        lastTestedOn: '3 January 2026',
        testedBy: 'A made-up team',
        testing: {
          pagesTested: 12,
          tools: ['A made-up tool'],
          manualChecks: ['Made-up check']
        },
        nonCompliances: [
          { issue: 'A made-up issue.', criterion: '1.1.1', fixBy: 'March 2026' }
        ],
        notYetTested: ['Made-up pages'],
        ...data
      }
    })

    test('accepts the statement, with nothing failing and nothing untested', () => {
      expect(validateItem(statement())).toEqual([])
      expect(
        validateItem(
          statement({
            compliance: 'full',
            nonCompliances: [],
            notYetTested: []
          })
        )
      ).toEqual([])
    })

    test('refuses an unknown compliance and a missing contact', () => {
      expect(
        fieldsOf(
          validateItem(
            statement({ compliance: 'mostly', contactEmail: undefined })
          )
        )
      ).toEqual(['data.contactEmail', 'data.compliance'])
    })
  })
})
