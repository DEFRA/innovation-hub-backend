import { pageShapes, shapeProblems } from './page-shapes.js'
import { validateItem } from './index.js'

describe('page shapes', () => {
  const shapes = {
    home: { text: ['title', 'intro'], prose: ['body'], media: ['hero'] }
  }

  test('accepts a page with every name in its shape, and more', () => {
    const data = {
      text: {
        title: 'A made-up title',
        intro: 'Made up',
        extra: 'Also made up'
      },
      prose: { body: [] },
      media: { hero: 'media/images/hero.svg' }
    }

    expect(shapeProblems({ key: 'home', data }, shapes)).toEqual([])
  })

  test('names each missing name with its map', () => {
    const data = { text: { title: 'A made-up title' } }

    expect(shapeProblems({ key: 'home', data }, shapes)).toEqual([
      {
        field: 'data.text.intro',
        message: '"data.text.intro" is required for the home page'
      },
      {
        field: 'data.prose.body',
        message: '"data.prose.body" is required for the home page'
      },
      {
        field: 'data.media.hero',
        message: '"data.media.hero" is required for the home page'
      }
    ])
  })

  test('refuses a page the site does not have', () => {
    expect(
      validateItem({
        kind: 'page',
        key: 'a-made-up-page',
        data: { text: { title: 'Made up' } }
      })
    ).toEqual([
      {
        field: 'key',
        message:
          '"key" must be one of the pages the site has, not "a-made-up-page"'
      }
    ])
  })

  test("has a shape for each of today's 30 page keys, each with three lists", () => {
    expect(Object.keys(pageShapes)).toHaveLength(30)
    for (const shape of Object.values(pageShapes)) {
      expect(Object.keys(shape).sort()).toEqual(['media', 'prose', 'text'])
    }
  })
})
