import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import yazl from 'yazl'

import {
  checkPackage,
  limits,
  openFolderPackage,
  openZipPackage
} from './package.js'
import {
  madeUpItems as items,
  madeUpPage,
  madeUpSvg as svg,
  packageFiles
} from '#/common/test-helpers/content-package.js'
import { CardPlacementError } from './compose-cards.js'

let folder

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'package-test-'))
})

afterEach(async () => {
  await rm(folder, { recursive: true, force: true })
})

async function writeZip(files, { folders = [], links = [] } = {}) {
  const zip = new yazl.ZipFile()
  for (const [name, contents] of Object.entries(files)) {
    zip.addBuffer(Buffer.from(contents), name, { mtime: new Date(0) })
  }
  for (const name of folders) zip.addEmptyDirectory(name)
  for (const name of links) {
    zip.addBuffer(Buffer.from('/etc/passwd'), name, { mode: 0o120777 })
  }
  zip.end()
  const path = join(folder, 'package.zip')
  await pipeline(zip.outputStream, createWriteStream(path))
  return path
}

async function check(files, options) {
  const source = await openZipPackage(await writeZip(files, options))
  try {
    return await checkPackage(source)
  } finally {
    source.close()
  }
}

const codes = (result) => result.errors.map(({ code }) => code)

describe('#checkPackage', () => {
  test('accepts a valid package, and says what to load', async () => {
    const result = await check(packageFiles())

    expect(result.errors).toEqual([])
    expect(result.errorCount).toBe(0)
    expect(result.manifest).toMatchObject({
      formatVersion: 1,
      snapshotCommit: '0123abc'
    })
    expect(result.items).toEqual(items())
    expect(result.media).toEqual([
      { path: 'media/images/hero.png', size: 17, contentType: 'image/png' },
      {
        path: 'media/images/logo.svg',
        size: svg.length,
        contentType: 'image/svg+xml'
      }
    ])
    expect(result.summary).toEqual({
      items: { page: 2, oldAddress: 1 },
      media: 2,
      unusedMedia: ['media/images/unused.png']
    })
  })

  test('reads media only when asked, at their stated size', async () => {
    const source = await openZipPackage(await writeZip(packageFiles()))

    expect((await source.read('media/images/hero.png')).toString()).toBe(
      'made-up png bytes'
    )
    source.close()
  })

  describe('the file', () => {
    test('refuses a file that is not a zip', async () => {
      const path = join(folder, 'not.zip')
      await writeFile(path, 'not a zip')

      await expect(openZipPackage(path)).rejects.toMatchObject({
        problem: { code: 'PACKAGE_NOT_ZIP', where: 'package' }
      })
    })

    test('refuses a zip larger than the limit', async () => {
      const path = join(folder, 'large.zip')
      await writeFile(path, '')
      await import('node:fs/promises').then(({ truncate }) =>
        truncate(path, limits.packageSize + 1)
      )

      await expect(openZipPackage(path)).rejects.toMatchObject({
        problem: { code: 'PACKAGE_TOO_LARGE' }
      })
    })

    test('refuses a zip with a name that climbs out, with no other reading', async () => {
      const path = await writeZip(
        packageFiles({ extra: { 'media/xx.png': 'x' } })
      )
      // yazl will not write such a name, so change one of the same length in place.
      const bytes = await readFile(path)
      await writeFile(
        path,
        Buffer.from(
          bytes.toString('latin1').replaceAll('media/xx.png', '../../x.png'),
          'latin1'
        )
      )

      await expect(openZipPackage(path)).rejects.toMatchObject({
        problem: { code: 'PACKAGE_UNSAFE_ENTRY' }
      })
    })

    test('refuses folders, links and anything outside the allowed entries', async () => {
      const result = await check(
        packageFiles({ extra: { 'notes.txt': 'x' } }),
        {
          folders: ['media/empty'],
          links: ['media/link.png']
        }
      )

      expect(result.errors).toEqual([
        {
          code: 'PACKAGE_ENTRY_NOT_ALLOWED',
          where: 'notes.txt',
          message:
            'A package holds only package.json, items.json and files under media/'
        },
        {
          code: 'PACKAGE_FOLDER_ENTRY',
          where: 'media/empty/',
          message: 'The zip has a folder entry; a package holds files only'
        },
        {
          code: 'PACKAGE_LINK_ENTRY',
          where: 'media/link.png',
          message: 'The zip has a link; links are not allowed'
        }
      ])
    })
  })

  describe('package.json and items.json', () => {
    test('refuses a package with neither', async () => {
      expect(codes(await check({ 'media/a.png': 'x' }))).toEqual([
        'PACKAGE_FILE_MISSING',
        'PACKAGE_FILE_MISSING'
      ])
    })

    test('refuses an unknown format version, and checks nothing more', async () => {
      const result = await check(
        packageFiles({
          manifest: { formatVersion: 2 },
          itemList: [{ kind: 'poster' }]
        })
      )

      expect(result.errors).toEqual([
        {
          code: 'FORMAT_VERSION_UNKNOWN',
          where: 'package.json',
          message: 'This service reads format version 1, not 2'
        }
      ])
    })

    test('refuses a package.json without its details', async () => {
      const result = await check(
        packageFiles({
          manifest: { snapshotCommit: 'not a commit', createdAt: 'today' }
        })
      )

      expect(codes(result)).toEqual([
        'PACKAGE_JSON_INVALID',
        'PACKAGE_JSON_INVALID'
      ])
    })

    test('refuses items.json that does not match its content hash', async () => {
      const files = packageFiles()
      files['items.json'] = files['items.json'].replace('Made-up', 'Changed')

      expect(codes(await check(files))).toEqual(['CONTENT_HASH_MISMATCH'])
    })

    test('refuses JSON that cannot be read', async () => {
      const files = packageFiles()
      files['package.json'] = '{ not json'

      expect(codes(await check(files))).toEqual(['PACKAGE_JSON_UNREADABLE'])
    })

    test('refuses items.json without a list of items', async () => {
      const files = packageFiles()
      files['items.json'] = '{"things":[]}'
      files['package.json'] = JSON.stringify({
        ...JSON.parse(files['package.json']),
        contentHash: createHash('sha256')
          .update(files['items.json'])
          .digest('hex')
      })

      expect(codes(await check(files))).toEqual(['ITEMS_JSON_INVALID'])
    })
  })

  describe('items', () => {
    test('lists every problem with every item, naming it', async () => {
      const list = items()
      list[1].data = {}
      list.push({ kind: 'poster', key: 'x', data: {} }, { kind: 'page' })

      const result = await check(packageFiles({ itemList: list }))

      expect(result.errors).toEqual([
        {
          code: 'ITEM_INVALID',
          where: 'page about',
          message: '"data" must contain at least one of [text, prose, media]'
        },
        {
          code: 'ITEM_INVALID',
          where: 'poster x',
          message: '"kind" must be a known kind of content'
        },
        { code: 'ITEM_INVALID', where: 'item 5', message: '"key" is required' },
        { code: 'ITEM_INVALID', where: 'item 5', message: '"data" is required' }
      ])
    })

    test('refuses a repeated kind and key, and a repeated path', async () => {
      const list = items()
      list.push(
        madeUpPage('about'),
        madeUpPage('challenges', { path: '/about' })
      )

      const result = await check(packageFiles({ itemList: list }))

      expect(result.errors).toEqual([
        {
          code: 'ITEM_DUPLICATE_KEY',
          where: 'page about',
          message: 'Another item has this kind and key'
        },
        {
          code: 'ITEM_DUPLICATE_PATH',
          where: 'page challenges',
          message: 'page about has the same path'
        }
      ])
    })

    test('refuses copy with markup or an unsafe link, naming the item', async () => {
      const list = items()
      list[1].data = {
        prose: {
          intro: [
            {
              type: 'paragraph',
              content: [
                { text: '<script>alert(1)</script>' },
                { link: 'javascript:alert(1)', content: [{ text: 'Click' }] }
              ]
            }
          ]
        }
      }

      expect((await check(packageFiles({ itemList: list }))).errors).toEqual([
        {
          code: 'ITEM_INVALID',
          where: 'page about',
          message: '"data.prose.intro[0].content[0].text" must not hold markup'
        },
        {
          code: 'ITEM_INVALID',
          where: 'page about',
          message:
            '"data.prose.intro[0].content[1].link" must be a path on the Hub, an https: address or a mailto: address'
        }
      ])
    })

    test('reports the first 200 problems, and how many there are', async () => {
      const list = Array.from({ length: 250 }, (_, i) => ({
        kind: 'poster',
        key: `p${i}`,
        data: {}
      }))

      const result = await check(packageFiles({ itemList: list }))

      expect(result.errors).toHaveLength(200)
      expect(result.errorCount).toBe(250)
      expect(result.items).toBeUndefined()
    })
  })

  describe('media', () => {
    test('refuses media an item uses but the package does not hold', async () => {
      const files = packageFiles()
      delete files['media/images/hero.png']

      expect((await check(files)).errors).toEqual([
        {
          code: 'MEDIA_MISSING',
          where: 'page home',
          message: 'media/images/hero.png is not in the package'
        }
      ])
    })

    test('refuses a type of file that is not allowed, or has no extension', async () => {
      const list = items()
      list[0].data.media = { a: 'media/run.exe', b: 'media/noextension' }

      const result = await check(
        packageFiles({
          itemList: list,
          extra: { 'media/run.exe': 'x', 'media/noextension': 'y' }
        })
      )

      expect(codes(result)).toEqual([
        'MEDIA_TYPE_NOT_ALLOWED',
        'MEDIA_TYPE_NOT_ALLOWED'
      ])
    })

    test.each([
      ['a script', '<svg><script>alert(1)</script></svg>'],
      ['an event handler', '<svg><rect onload="alert(1)"/></svg>'],
      ['foreignObject', '<svg><foreignObject><p>x</p></foreignObject></svg>'],
      [
        'a javascript: link',
        '<svg><a href="javascript:alert(1)"><rect/></a></svg>'
      ]
    ])('refuses an SVG with %s', async (_, unsafe) => {
      const result = await check(
        packageFiles({ extra: { 'media/images/logo.svg': unsafe } })
      )

      expect(result.errors).toEqual([
        {
          code: 'MEDIA_UNSAFE_SVG',
          where: 'media/images/logo.svg',
          message:
            'The SVG holds a script, an event handler, foreignObject or a javascript: link'
        }
      ])
    })

    test('refuses a media file larger than the limit', async () => {
      const source = await openZipPackage(await writeZip(packageFiles()))
      source.entries.get('media/images/hero.png').size =
        limits.mediaFileSize + 1

      expect(codes(await checkPackage(source))).toEqual(['MEDIA_TOO_LARGE'])
      source.close()
    })
  })

  describe('old addresses', () => {
    test('refuses an old address that is a current path, or leads nowhere', async () => {
      const list = items()
      list.push(
        { kind: 'oldAddress', key: 'about', data: { from: '/about', to: '/' } },
        {
          kind: 'oldAddress',
          key: 'gone',
          data: { from: '/gone', to: '/nowhere' }
        }
      )

      expect((await check(packageFiles({ itemList: list }))).errors).toEqual([
        {
          code: 'OLD_ADDRESS_CLASHES',
          where: 'oldAddress about',
          message:
            '/about is the path of a current item, so it cannot be an old address'
        },
        {
          code: 'OLD_ADDRESS_LEADS_NOWHERE',
          where: 'oldAddress gone',
          message: '/nowhere is not the path of any item in the package'
        }
      ])
    })
  })
})

describe('#openFolderPackage', () => {
  async function writeFolder(files) {
    for (const [name, contents] of Object.entries(files)) {
      const path = join(folder, 'package', name)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, contents)
    }
    return join(folder, 'package')
  }

  describe('with the service’s cards composed in', () => {
    async function composing(compose) {
      const source = await openZipPackage(await writeZip(packageFiles()))
      try {
        return await checkPackage(source, { compose })
      } finally {
        source.close()
      }
    }

    test('loads the items composed, with their media, and gives back what was left out', async () => {
      // The composed home page uses the image the package's own items leave unused
      const composed = (item) =>
        item.key === 'home'
          ? JSON.parse(
              JSON.stringify(item).replaceAll(
                'media/images/hero.png',
                'media/images/unused.png'
              )
            )
          : item
      const result = await composing((given) => ({
        items: given.map(composed),
        leftOut: ['made-up-left-out']
      }))

      expect(result.errors).toEqual([])
      expect(result.items).toEqual(items().map(composed))
      expect(result.media.map(({ path }) => path)).toContain(
        'media/images/unused.png'
      )
      expect(result.unusedMedia).not.toContain('media/images/unused.png')
      expect(result.leftOut).toEqual(['made-up-left-out'])
    })

    test('reports a card whose place the package lacks', async () => {
      const result = await composing(() => {
        throw new CardPlacementError(
          'Card 13 is placed in an area the version lacks: made-up-wild'
        )
      })

      expect(result.errors).toEqual([
        {
          code: 'CARD_NOT_PLACED',
          where: 'cards',
          message:
            'Card 13 is placed in an area the version lacks: made-up-wild'
        }
      ])
    })

    test('checks the composed items as the package’s are', async () => {
      const result = await composing((given) => ({
        items: [...given, { kind: 'page', key: 'broken' }],
        leftOut: []
      }))

      expect(result.errorCount).toBeGreaterThan(0)
    })
  })

  test('reads a folder laid out like a package, with the same checks', async () => {
    const source = await openFolderPackage(await writeFolder(packageFiles()))
    const result = await checkPackage(source)

    expect(result.errors).toEqual([])
    expect(result.media.map(({ path }) => path)).toEqual([
      'media/images/hero.png',
      'media/images/logo.svg'
    ])
    expect((await source.read('media/images/hero.png')).toString()).toBe(
      'made-up png bytes'
    )
  })

  test('refuses links in the folder', async () => {
    const path = await writeFolder(packageFiles())
    await symlink('/etc/hosts', join(path, 'media', 'link.png'))

    expect(codes(await checkPackage(await openFolderPackage(path)))).toEqual([
      'PACKAGE_LINK_ENTRY'
    ])
  })
})
