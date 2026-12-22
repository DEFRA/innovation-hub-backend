import { blocks } from './blocks.js'

const paragraph = (...content) => ({ type: 'paragraph', content })

function errorFor(value) {
  return blocks.validate(value, { abortEarly: false }).error?.message
}

describe('#blocks', () => {
  describe('allows', () => {
    test.each([
      ['a paragraph of plain text', [paragraph({ text: 'Made-up copy.' })]],
      [
        'emphasis and strong runs',
        [
          paragraph(
            { text: 'Plain, ' },
            { text: 'emphasised', emphasis: true },
            { text: ' and ' },
            { text: 'strong', strong: true }
          )
        ]
      ],
      [
        'headings at levels 2 to 4',
        [2, 3, 4].map((level) => ({
          type: 'heading',
          level,
          content: [{ text: 'A made-up heading' }]
        }))
      ],
      [
        'a link to a path on the Hub',
        [
          paragraph({
            link: '/experiment/made-up?view=all#top',
            content: [{ text: 'An experiment' }]
          })
        ]
      ],
      [
        'a link to an https: address',
        [
          paragraph({
            link: 'https://example.com/page',
            content: [{ text: 'Elsewhere', strong: true }]
          })
        ]
      ],
      [
        'a link to a mailto: address',
        [
          paragraph({
            link: 'mailto:team@example.com',
            content: [{ text: 'Email us' }]
          })
        ]
      ],
      [
        'ordered and unordered lists, nested',
        [
          {
            type: 'list',
            ordered: false,
            items: [
              [paragraph({ text: 'First' })],
              [
                paragraph({ text: 'Second' }),
                {
                  type: 'list',
                  ordered: true,
                  items: [[paragraph({ text: 'Second, part one' })]]
                }
              ]
            ]
          }
        ]
      ],
      ['text with a less-than sign', [paragraph({ text: 'Fewer than 5 < 10' })]]
    ])('%s', (_, value) => {
      expect(errorFor(value)).toBeUndefined()
    })
  })

  describe('refuses', () => {
    test.each([
      ['no blocks', [], 'must contain at least 1 items'],
      [
        'an unknown block type',
        [{ type: 'image', src: '/a.png' }],
        'heading, paragraph or list'
      ],
      [
        'a heading at level 1',
        [{ type: 'heading', level: 1, content: [{ text: 'Big' }] }],
        'greater than or equal to 2'
      ],
      [
        'a heading at level 5',
        [{ type: 'heading', level: 5, content: [{ text: 'Small' }] }],
        'less than or equal to 4'
      ],
      [
        'an empty run of text',
        [paragraph({ text: '' })],
        'is not allowed to be empty'
      ],
      [
        'a paragraph with no content',
        [paragraph()],
        'must contain at least 1 items'
      ],
      [
        'an unknown field on a block',
        [{ ...paragraph({ text: 'Copy' }), style: 'color: red' }],
        '"[0].style" is not allowed'
      ],
      [
        'an unknown mark on a run',
        [paragraph({ text: 'Copy', underline: true })],
        'is not allowed'
      ],
      [
        'markup in text',
        [paragraph({ text: 'Copy <script>alert(1)</script>' })],
        'must not hold markup'
      ],
      [
        'an HTML comment in text',
        [paragraph({ text: 'Copy <!-- note -->' })],
        'must not hold markup'
      ],
      [
        'a javascript: link',
        [
          paragraph({
            link: 'javascript:alert(1)',
            content: [{ text: 'Click' }]
          })
        ],
        'a path on the Hub'
      ],
      [
        'an http: link',
        [paragraph({ link: 'http://example.com', content: [{ text: 'Old' }] })],
        'a path on the Hub'
      ],
      [
        'a link that leaves the site with two slashes',
        [paragraph({ link: '//example.com', content: [{ text: 'Away' }] })],
        'a path on the Hub'
      ],
      [
        'a mailto: link without an email address',
        [paragraph({ link: 'mailto:someone', content: [{ text: 'Email' }] })],
        'a path on the Hub'
      ],
      [
        'a link inside a link',
        [
          paragraph({
            link: '/a',
            content: [{ link: '/b', content: [{ text: 'Twice' }] }]
          })
        ],
        'is not allowed'
      ],
      [
        'a list without items',
        [{ type: 'list', ordered: true, items: [] }],
        'must contain at least 1 items'
      ],
      [
        'a list without ordered',
        [{ type: 'list', items: [[paragraph({ text: 'One' })]] }],
        '"[0].ordered" is required'
      ],
      [
        'a block in a list that is not a block',
        [{ type: 'list', ordered: false, items: [[{ type: 'table' }]] }],
        'heading, paragraph or list'
      ]
    ])('%s', (_, value, message) => {
      expect(errorFor(value)).toContain(message)
    })
  })
})
