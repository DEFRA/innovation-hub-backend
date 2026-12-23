import { createHash } from 'node:crypto'
import yazl from 'yazl'

import { pageShapes } from '#/content/kinds/page-shapes.js'

/**
 * Builds made-up content packages for tests. Nothing here is real content.
 */

export const madeUpSvg =
  '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>'

// Made-up copy for every name the home page's shape asks for
const homeText = Object.fromEntries(
  pageShapes.home.text.map((name) => [name, `Made-up ${name}`])
)

/** A made-up page item with made-up copy for every name its page's shape asks for. */
export function madeUpPage(key, item = {}) {
  const shape = pageShapes[key]
  const named = (names, value) =>
    names.length > 0 &&
    Object.fromEntries(names.map((name) => [name, value(name)]))
  const parts = {
    text: named(shape.text, (name) => `Made-up ${name}`),
    prose: named(shape.prose, (name) => [
      { type: 'paragraph', content: [{ text: `Made-up ${name}` }] }
    ]),
    media: named(shape.media, () => 'media/images/hero.png')
  }
  return {
    kind: 'page',
    key,
    data: Object.fromEntries(
      Object.entries(parts).filter(([, value]) => value)
    ),
    ...item
  }
}

export function madeUpItems(heading = 'A made-up home page') {
  return [
    {
      kind: 'page',
      key: 'home',
      path: '/',
      data: {
        text: { ...homeText, heading },
        media: { hero: 'media/images/hero.png', logo: 'media/images/logo.svg' }
      }
    },
    madeUpPage('about', { path: '/about' }),
    {
      kind: 'oldAddress',
      key: 'about-us',
      data: { from: '/about-us', to: '/about' }
    }
  ]
}

/** The files of a package, by name. */
export function packageFiles({
  itemList = madeUpItems(),
  manifest = {},
  extra = {}
} = {}) {
  const itemsJson = JSON.stringify({ items: itemList })
  return {
    'package.json': JSON.stringify({
      formatVersion: 1,
      snapshotCommit: '0123abc',
      contentHash: createHash('sha256').update(itemsJson).digest('hex'),
      createdAt: '2026-12-22T13:16:00Z',
      ...manifest
    }),
    'items.json': itemsJson,
    'media/images/hero.png': 'made-up png bytes',
    'media/images/logo.svg': madeUpSvg,
    'media/images/unused.png': 'not used by any item',
    ...extra
  }
}

/** A zip of the files, in memory. */
export async function zipOf(files) {
  const zip = new yazl.ZipFile()
  for (const [name, contents] of Object.entries(files)) {
    zip.addBuffer(Buffer.from(contents), name, { mtime: new Date(0) })
  }
  zip.end()

  const chunks = []
  for await (const chunk of zip.outputStream) chunks.push(chunk)
  return Buffer.concat(chunks)
}
