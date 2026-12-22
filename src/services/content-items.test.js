import { MongoClient } from 'mongodb'

import {
  findActiveItem,
  findActiveMediaFile,
  findActivePath,
  insertContentItems,
  insertMediaFiles,
  listActiveItems,
  prepareContentItems
} from './content-items.js'
import {
  activateContentVersion,
  completeContentVersion,
  createContentVersion,
  prepareContentVersions
} from './content-versions.js'

// Made-up content only.
const page = (key, overrides = {}) => ({
  kind: 'page',
  key,
  path: `/${key}`,
  data: {
    text: { heading: `The ${key} heading` },
    media: { hero: `media/images/${key}.png` }
  },
  ...overrides
})

const media = (path, hash) => ({
  path,
  key: `media/${hash}.png`,
  contentType: 'image/png',
  size: 100
})

describe('content items', () => {
  let client
  let db

  beforeAll(async () => {
    client = await MongoClient.connect(globalThis.__MONGO_URI__)
    db = client.db('content-items-test')
  })

  beforeEach(async () => {
    await db.dropDatabase()
    await prepareContentVersions(db)
    await prepareContentItems(db)
  })

  afterAll(async () => {
    await client.close()
  })

  async function buildVersion(id, newItems, files = []) {
    await createContentVersion(db, { id, source: 'fixture' })
    await insertContentItems(db, id, newItems)
    await insertMediaFiles(db, id, files)
    await completeContentVersion(db, id)
  }

  const activate = (id) =>
    activateContentVersion(db, id, { switchedBy: 'seed' })

  describe('writing', () => {
    test('stores items and media against their version', async () => {
      await createContentVersion(db, { id: 'v1', source: 'fixture' })
      await insertContentItems(db, 'v1', [
        page('about', { order: 2 }),
        { kind: 'page', key: 'footer', data: { text: { note: 'Made up' } } }
      ])
      await insertMediaFiles(db, 'v1', [media('media/images/about.png', 'aa')])

      expect(
        await db
          .collection('contentItems')
          .find({}, { projection: { _id: 0 } })
          .sort({ key: 1 })
          .toArray()
      ).toEqual([
        { versionId: 'v1', ...page('about', { order: 2 }) },
        {
          versionId: 'v1',
          kind: 'page',
          key: 'footer',
          data: { text: { note: 'Made up' } }
        }
      ])
      expect(
        await db
          .collection('mediaFiles')
          .findOne({}, { projection: { _id: 0 } })
      ).toEqual({ versionId: 'v1', ...media('media/images/about.png', 'aa') })
    })

    test('accepts empty lists', async () => {
      await createContentVersion(db, { id: 'v1', source: 'fixture' })

      await insertContentItems(db, 'v1', [])
      await insertMediaFiles(db, 'v1', [])

      expect(await db.collection('contentItems').countDocuments()).toBe(0)
    })

    test('refuses to write to a version that is not being built', async () => {
      await buildVersion('v1', [])

      await expect(
        insertContentItems(db, 'v1', [page('late')])
      ).rejects.toThrow(/not being built/)
      await expect(
        insertMediaFiles(db, 'v1', [media('media/late.png', 'bb')])
      ).rejects.toThrow(/not being built/)
      await expect(
        insertContentItems(db, 'missing', [page('late')])
      ).rejects.toThrow(/not being built/)
    })

    test('the database refuses a repeated key, path or media path in a version', async () => {
      await createContentVersion(db, { id: 'v1', source: 'fixture' })
      await insertContentItems(db, 'v1', [page('about')])
      await insertMediaFiles(db, 'v1', [media('media/a.png', 'aa')])

      await expect(
        insertContentItems(db, 'v1', [page('about', { path: '/other' })])
      ).rejects.toThrow(/duplicate key/)
      await expect(
        insertContentItems(db, 'v1', [page('other', { path: '/about' })])
      ).rejects.toThrow(/duplicate key/)
      await expect(
        insertMediaFiles(db, 'v1', [media('media/a.png', 'cc')])
      ).rejects.toThrow(/duplicate key/)
    })

    test('the same key and path may appear in two versions', async () => {
      await buildVersion('v1', [page('about')])
      await buildVersion('v2', [page('about')])

      expect(await db.collection('contentItems').countDocuments()).toBe(2)
    })
  })

  describe('reading', () => {
    test('finds nothing when no version is active', async () => {
      await buildVersion('v1', [page('about')])

      expect(await findActiveItem(db, 'page', 'about')).toBeNull()
      expect(await listActiveItems(db, 'page')).toBeNull()
      expect(await findActivePath(db, '/about')).toBeNull()
      expect(await findActiveMediaFile(db, 'media/a.png')).toBeNull()
    })

    test('finds an item by kind and key, with its media addresses', async () => {
      await buildVersion(
        'v1',
        [page('about', { order: 1 })],
        [media('media/images/about.png', 'abc123')]
      )
      await activate('v1')

      expect(await findActiveItem(db, 'page', 'about')).toEqual({
        version: 'v1',
        ...page('about', { order: 1 }),
        media: { 'media/images/about.png': '/media/abc123.png' }
      })
      expect(await findActiveItem(db, 'page', 'missing')).toBeNull()
      expect(await findActiveItem(db, 'oldAddress', 'about')).toBeNull()
    })

    test('finds media used anywhere in an item, and leaves out paths with no file', async () => {
      await buildVersion(
        'v1',
        [
          {
            kind: 'page',
            key: 'gallery',
            data: {
              media: { first: 'media/one.png', missing: 'media/none.png' },
              text: { caption: 'Not a media path' }
            }
          }
        ],
        [media('media/one.png', 'one')]
      )
      await activate('v1')

      expect((await findActiveItem(db, 'page', 'gallery')).media).toEqual({
        'media/one.png': '/media/one.png'
      })
    })

    test('lists a kind in order, then by key', async () => {
      await buildVersion(
        'v1',
        [
          page('c', { order: 1 }),
          page('b', { order: 0 }),
          page('a', { order: 1 }),
          { kind: 'oldAddress', key: 'x', data: { from: '/x', to: '/a' } }
        ],
        [media('media/images/a.png', 'aa')]
      )
      await activate('v1')

      const list = await listActiveItems(db, 'page')

      expect(list.version).toBe('v1')
      expect(list.items.map(({ key }) => key)).toEqual(['b', 'a', 'c'])
      expect(list.items[1].media).toEqual({
        'media/images/a.png': '/media/aa.png'
      })
      expect(list.items[0].media).toEqual({})
    })

    test('lists nothing for a kind with no items', async () => {
      await buildVersion('v1', [page('about')])
      await activate('v1')

      expect(await listActiveItems(db, 'oldAddress')).toEqual({
        version: 'v1',
        items: []
      })
    })

    test('finds an item by its path, and an old address by its old path', async () => {
      await buildVersion('v1', [
        page('new-name'),
        {
          kind: 'oldAddress',
          key: 'experiment-old-name',
          data: { from: '/experiment/old-name', to: '/new-name' }
        }
      ])
      await activate('v1')

      expect(await findActivePath(db, '/new-name')).toMatchObject({
        kind: 'page',
        key: 'new-name'
      })
      expect(await findActivePath(db, '/experiment/old-name')).toEqual({
        redirectTo: '/new-name'
      })
      expect(await findActivePath(db, '/experiment-old-name')).toBeNull()
      expect(await findActivePath(db, '/unknown')).toBeNull()
    })

    test('finds a media file by its path', async () => {
      await buildVersion('v1', [], [media('media/a.png', 'aa')])
      await activate('v1')

      expect(await findActiveMediaFile(db, 'media/a.png')).toEqual(
        media('media/a.png', 'aa')
      )
      expect(await findActiveMediaFile(db, 'media/b.png')).toBeNull()
    })

    test('only ever reads the active version', async () => {
      await buildVersion(
        'v1',
        [page('about', { data: { text: { heading: 'First' } } })],
        [media('media/a.png', 'first')]
      )
      await buildVersion(
        'v2',
        [page('about', { data: { text: { heading: 'Second' } } }), page('new')],
        [media('media/a.png', 'second')]
      )
      await activate('v1')

      expect(
        (await findActiveItem(db, 'page', 'about')).data.text.heading
      ).toBe('First')
      expect(await findActiveItem(db, 'page', 'new')).toBeNull()
      expect((await findActiveMediaFile(db, 'media/a.png')).key).toBe(
        'media/first.png'
      )

      await activate('v2')

      expect(
        (await findActiveItem(db, 'page', 'about')).data.text.heading
      ).toBe('Second')
      expect((await listActiveItems(db, 'page')).items).toHaveLength(2)
      expect((await findActiveMediaFile(db, 'media/a.png')).key).toBe(
        'media/second.png'
      )
    })

    test('never reads a version still being built', async () => {
      await buildVersion('v1', [page('about')])
      await activate('v1')
      await createContentVersion(db, { id: 'v2', source: 'import' })
      await insertContentItems(db, 'v2', [page('draft')])

      expect(await findActiveItem(db, 'page', 'draft')).toBeNull()
      expect(await findActivePath(db, '/draft')).toBeNull()
    })
  })
})
