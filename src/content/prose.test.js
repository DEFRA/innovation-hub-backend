import { readFile } from 'node:fs/promises'
import path from 'node:path'

import { fixturePackageFolder } from '#/services/seed-fixtures.js'
import { blocksToMarkdown, markdownToBlocks } from './prose.js'

const blockTypes = new Set([
  'heading',
  'paragraph',
  'list',
  'quote',
  'break',
  'video',
  'diagram'
])

const isBlocks = (value) =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every((block) => blockTypes.has(block?.type))

// Every prose field in an item's data, with where it is
function* proseFields(value, at) {
  if (isBlocks(value)) {
    yield [at, value]
  } else if (Array.isArray(value)) {
    for (const [index, entry] of value.entries()) {
      yield* proseFields(entry, `${at}[${index}]`)
    }
  } else if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      yield* proseFields(entry, `${at}.${key}`)
    }
  }
}

const paragraph = (...content) => ({ type: 'paragraph', content })

describe('#markdownToBlocks', () => {
  test('reads paragraphs, headings, lists and quotes, with their marks and links', () => {
    const { blocks, problems } = markdownToBlocks(
      [
        '## A made-up heading',
        'Some **strong**, *emphasised* and `code` words, and [a link](/experiment/made-up).',
        '- First\n- Second',
        '1. One\n2. Two',
        '> A made-up quote'
      ].join('\n\n')
    )

    expect(problems).toEqual([])
    expect(blocks).toEqual([
      { type: 'heading', level: 2, content: [{ text: 'A made-up heading' }] },
      paragraph(
        { text: 'Some ' },
        { text: 'strong', strong: true },
        { text: ', ' },
        { text: 'emphasised', emphasis: true },
        { text: ' and ' },
        { text: 'code', code: true },
        { text: ' words, and ' },
        { link: '/experiment/made-up', content: [{ text: 'a link' }] },
        { text: '.' }
      ),
      {
        type: 'list',
        ordered: false,
        items: [[paragraph({ text: 'First' })], [paragraph({ text: 'Second' })]]
      },
      {
        type: 'list',
        ordered: true,
        items: [[paragraph({ text: 'One' })], [paragraph({ text: 'Two' })]]
      },
      { type: 'quote', blocks: [paragraph({ text: 'A made-up quote' })] }
    ])
  })

  test('reads a break, and a list drawn as steps', () => {
    const { blocks, problems } = markdownToBlocks(
      'Before\n\n[[break]]\n\n[[flow]]\n- Step one\n- Step two'
    )

    expect(problems).toEqual([])
    expect(blocks.map(({ type, style }) => [type, style])).toEqual([
      ['paragraph', undefined],
      ['break', undefined],
      ['list', 'flow']
    ])
  })

  test('gives no blocks and no problem for blank prose', () => {
    expect(markdownToBlocks('  \n\n ')).toEqual({ blocks: [], problems: [] })
    expect(markdownToBlocks(undefined)).toEqual({ blocks: [], problems: [] })
  })

  test.each([
    ['<b>Bold</b> words', 'Web page code (HTML) cannot be used here'],
    ['![A picture](/made-up.png)', 'A picture cannot be used here'],
    [
      '    indented like code',
      'A block of code, or a line that starts with four spaces or a tab, cannot be used here'
    ],
    ['Above\n\n---\n\nBelow', 'A line across the page cannot be used here'],
    ['# A top heading', 'Start a heading with ##, ### or ####, not #'],
    [
      '[A link](javascript:alert(1))',
      'Each link must go to a page on the Hub (starting /), an https:// address or a mailto: address'
    ],
    [
      '[A link](http://example.com)',
      'Each link must go to a page on the Hub (starting /), an https:// address or a mailto: address'
    ],
    [
      'A line  \nbroken in two',
      'A line break inside a paragraph (two spaces or a backslash at the end of a line) cannot be used here'
    ],
    [
      '[[flow]]\n\nNot a list',
      'Put [[flow]] on the line directly above a list'
    ],
    [
      '[[sparkle]]',
      '[[sparkle]] is not something the Hub can show. Remove it, or use [[break]] or [[flow]]'
    ],
    ['> ## A heading in a quote', 'A quote can hold only paragraphs'],
    [
      '- [[break]]',
      'Put [[break]] on a line of its own, not in a list or quote'
    ]
  ])('refuses %j, saying why in plain words', (markdown, problem) => {
    expect(markdownToBlocks(markdown).problems).toContain(problem)
  })

  describe('videos and diagrams', () => {
    const video = {
      type: 'video',
      media: 'media/videos/made-up.mp4',
      poster: 'media/images/made-up.jpg'
    }
    const diagram = { type: 'diagram', name: 'prevent-reconcile' }
    const videoLine =
      '[[video: media/videos/made-up.mp4 | poster: media/images/made-up.jpg]]'

    test('keeps one that was there', () => {
      const { blocks, problems } = markdownToBlocks(
        `${videoLine}\n\n[[diagram: prevent-reconcile]]`,
        { keep: [paragraph({ text: 'Made-up' }), video, diagram] }
      )

      expect(problems).toEqual([])
      expect(blocks).toEqual([video, diagram])
    })

    test('keeps any in prose the backend has already accepted', () => {
      const { blocks, problems } = markdownToBlocks(videoLine, {
        trusted: true
      })

      expect(problems).toEqual([])
      expect(blocks).toEqual([video])
    })

    test.each([
      ['a new video', '[[video: media/videos/other.mp4]]'],
      ['a changed video', '[[video: media/videos/made-up.mp4]]'],
      ['a new diagram', '[[diagram: prevent-reconcile]]']
    ])('refuses %s', (_what, line) => {
      const { problems } = markdownToBlocks(line, { keep: [video] })

      expect(problems).toEqual([
        `${line} cannot be added or changed here: an editor places videos and diagrams. Remove it, or put back the one that was there`
      ])
    })
  })
})

describe('#blocksToMarkdown', () => {
  test('writes each kind of block as the Hub’s Markdown', () => {
    expect(
      blocksToMarkdown([
        { type: 'heading', level: 3, content: [{ text: 'Made-up' }] },
        paragraph(
          { text: 'Plain, ' },
          { text: 'strong', strong: true },
          { text: ' and ' },
          { text: 'both', strong: true, emphasis: true },
          { text: ' with ' },
          { link: 'https://example.com/a(b)', content: [{ text: 'a link' }] }
        ),
        {
          type: 'list',
          ordered: false,
          style: 'flow',
          items: [[paragraph({ text: 'One' })], [paragraph({ text: 'Two' })]]
        },
        {
          type: 'quote',
          blocks: [paragraph({ text: 'Said' }), paragraph({ text: 'Again' })]
        },
        { type: 'break' },
        {
          type: 'video',
          media: 'media/videos/made-up.mp4',
          captions: 'media/v.vtt'
        }
      ])
    ).toBe(
      [
        '### Made-up',
        'Plain, **strong** and ***both*** with [a link](<https://example.com/a(b)>)',
        '[[flow]]',
        '- One\n- Two',
        '> Said\n>\n> Again',
        '[[break]]',
        '[[video: media/videos/made-up.mp4 | captions: media/v.vtt]]'
      ].join('\n\n')
    )
  })

  test('escapes only what would otherwise read as markup', () => {
    expect(
      blocksToMarkdown([
        paragraph({
          text: 'snake_case stays, _this_ and *that* and [[break]] do not'
        })
      ])
    ).toBe(
      'snake_case stays, \\_this\\_ and \\*that\\* and \\[\\[break\\]\\] do not'
    )
  })

  test.each([
    ['a heading', '## Not a heading'],
    ['a list', '- Not a list'],
    ['a numbered list', '1984. Not a list'],
    ['a quote', '>Not a quote'],
    ['a rule', '---'],
    ['an underlined heading', 'Above\n==='],
    ['a marker', '[[flow]]'],
    ['a less-than sign', 'a < b, and a\\<b'],
    ['code', 'A `tick`'],
    ['a backslash', 'C:\\made-up\\path and a \\* star']
  ])('keeps text that looks like %s as text', (_what, text) => {
    const blocks = [paragraph({ text })]

    expect(markdownToBlocks(blocksToMarkdown(blocks))).toEqual({
      blocks,
      problems: []
    })
  })

  test.each([
    [
      'marks next to each other',
      [
        paragraph(
          { text: 'strong', strong: true },
          { text: 'em', emphasis: true },
          { text: ' plain' }
        )
      ]
    ],
    [
      'code with a backtick',
      [paragraph({ text: 'Run ' }, { text: 'a`b', code: true })]
    ],
    [
      'two lists in a row',
      [
        {
          type: 'list',
          ordered: false,
          items: [[paragraph({ text: 'A' })]]
        },
        {
          type: 'list',
          ordered: false,
          items: [[paragraph({ text: 'B' })]]
        },
        { type: 'list', ordered: true, items: [[paragraph({ text: 'C' })]] },
        { type: 'list', ordered: true, items: [[paragraph({ text: 'D' })]] }
      ]
    ],
    [
      'a list item with more than one block',
      [
        {
          type: 'list',
          ordered: true,
          items: [
            [
              paragraph({ text: 'First' }),
              {
                type: 'list',
                ordered: false,
                items: [[paragraph({ text: 'Inner' })]]
              }
            ],
            [paragraph({ text: 'Second' }), paragraph({ text: 'More' })]
          ]
        }
      ]
    ],
    [
      'a paragraph over two lines',
      [paragraph({ text: 'One line\n- and a dash' })]
    ]
  ])('writes %s so they read back the same', (_what, blocks) => {
    expect(markdownToBlocks(blocksToMarkdown(blocks))).toEqual({
      blocks,
      problems: []
    })
  })

  test('moves spaces at a mark’s edges outside it, which reads the same', () => {
    const blocks = [
      paragraph(
        { text: 'a' },
        { text: ' strong ', strong: true },
        { text: 'b' }
      )
    ]

    expect(blocksToMarkdown(blocks)).toBe('a **strong** b')
  })

  test('every prose field of the made-up package reads back the same', async () => {
    const { items } = JSON.parse(
      await readFile(path.join(fixturePackageFolder, 'items.json'), 'utf8')
    )
    const fields = items.flatMap((item) => [
      ...proseFields(item.data, `${item.kind}/${item.key}`)
    ])

    expect(fields.length).toBeGreaterThan(50)
    for (const [at, blocks] of fields) {
      const { blocks: read, problems } = markdownToBlocks(
        blocksToMarkdown(blocks),
        { keep: blocks }
      )

      expect({ at, problems, read }).toEqual({ at, problems: [], read: blocks })
    }
  })
})
