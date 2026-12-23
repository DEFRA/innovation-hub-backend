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
        'code, which may look like markup',
        [
          paragraph(
            { text: 'Make it one ' },
            { text: '<a>', code: true },
            { text: ' with ' },
            { text: 'aria-live="polite"', code: true, strong: true }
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
      [
        'text with a less-than sign',
        [paragraph({ text: 'Fewer than 5 < 10' })]
      ],
      [
        'quotes, each line its own paragraph',
        [
          {
            type: 'quote',
            blocks: [
              paragraph({ text: 'A made-up line.' }),
              paragraph({ text: 'Another, ' }, { text: 'strong', strong: true })
            ]
          }
        ]
      ],
      [
        'a break, a video and a diagram between paragraphs',
        [
          paragraph({ text: 'Before.' }),
          { type: 'break' },
          {
            type: 'video',
            media: 'media/assets/made-up.mp4',
            poster: 'media/assets/made-up-poster.jpg',
            captions: 'media/assets/made-up.vtt'
          },
          { type: 'diagram', name: 'evidence-stack' },
          paragraph({ text: 'After.' })
        ]
      ],
      [
        'a list drawn as a flow',
        [
          {
            type: 'list',
            ordered: false,
            style: 'flow',
            items: [
              [paragraph({ text: 'First' })],
              [paragraph({ text: 'Then' })]
            ]
          }
        ]
      ]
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
        'heading, paragraph, list, quote, break, video or diagram'
      ],
      [
        'a quote holding something other than paragraphs',
        [
          {
            type: 'quote',
            blocks: [{ type: 'heading', level: 2, content: [{ text: 'H' }] }]
          }
        ],
        'must be [paragraph]'
      ],
      [
        'an empty quote',
        [{ type: 'quote', blocks: [] }],
        'must contain at least 1 items'
      ],
      [
        'a diagram the site does not draw',
        [{ type: 'diagram', name: 'a-made-up-diagram' }],
        'must be one of [assembly-line-api'
      ],
      [
        'a video that is not an MP4',
        [{ type: 'video', media: 'media/assets/made-up.png' }],
        'must be an MP4 video'
      ],
      [
        'a video poster that is not an image',
        [
          {
            type: 'video',
            media: 'media/assets/made-up.mp4',
            poster: 'media/assets/made-up.mp4'
          }
        ],
        'must be a JPEG, PNG or WebP image'
      ],
      [
        'video captions that are not WebVTT',
        [
          {
            type: 'video',
            media: 'media/assets/made-up.mp4',
            captions: 'media/assets/made-up.srt'
          }
        ],
        'must be a WebVTT captions file'
      ],
      [
        'a video outside media/',
        [{ type: 'video', media: '/assets/made-up.mp4' }],
        'must be the path of a file under media/'
      ],
      [
        'a list style other than flow',
        [
          {
            type: 'list',
            ordered: false,
            style: 'fancy',
            items: [[paragraph({ text: 'A' })]]
          }
        ],
        'must be [flow]'
      ],
      [
        'a break holding copy',
        [{ type: 'break', content: [{ text: 'Copy' }] }],
        'is not allowed'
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
        'markup in text that is not code',
        [paragraph({ text: 'Make it one <a>' }, { text: '<a>', code: false })],
        'must not hold markup'
      ],
      [
        'empty code',
        [paragraph({ text: '', code: true })],
        'not allowed to be empty'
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
        'heading, paragraph, list, quote, break, video or diagram'
      ]
    ])('%s', (_, value, message) => {
      expect(errorFor(value)).toContain(message)
    })
  })
})
