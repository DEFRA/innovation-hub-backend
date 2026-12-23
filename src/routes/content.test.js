import Hapi from '@hapi/hapi'
import { MongoClient } from 'mongodb'

import { content } from './content.js'
import {
  insertContentItems,
  insertMediaFiles,
  prepareContentItems
} from '#/services/content-items.js'
import {
  activateContentVersion,
  completeContentVersion,
  createContentVersion,
  prepareContentVersions
} from '#/services/content-versions.js'
import {
  madeUpItems,
  madeUpPage
} from '#/common/test-helpers/content-package.js'

describe('GET /content/active', () => {
  let client
  let db
  let server

  beforeAll(async () => {
    client = await MongoClient.connect(globalThis.__MONGO_URI__)
    db = client.db('content-route-test')
    server = Hapi.server()
    server.decorate('request', 'db', () => db, { apply: true })
    server.route(content)
    await server.initialize()
  })

  beforeEach(async () => {
    await db.dropDatabase()
    await prepareContentVersions(db)
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
    await client.close()
  })

  test('returns the active version', async () => {
    const createdAt = new Date('2026-01-01T00:00:00Z')
    await createContentVersion(db, {
      id: 'v1',
      source: 'fixture',
      now: createdAt
    })
    await completeContentVersion(db, 'v1')
    await activateContentVersion(db, 'v1', { switchedBy: 'seed' })

    const response = await server.inject({ url: '/content/active' })

    expect(response.statusCode).toBe(200)
    expect(JSON.parse(response.payload)).toEqual({
      id: 'v1',
      source: 'fixture',
      createdAt: '2026-01-01T00:00:00.000Z',
      contentDate: '2026-01-01T00:00:00.000Z',
      status: 'complete',
      active: true
    })
  })

  test('answers 404 when no version is active', async () => {
    const response = await server.inject({ url: '/content/active' })

    expect(response.statusCode).toBe(404)
  })
})

describe('reading the active version', () => {
  let client
  let db
  let server

  const heroKey = `media/${'a'.repeat(64)}.png`
  const logoKey = `media/${'b'.repeat(64)}.svg`

  beforeAll(async () => {
    client = await MongoClient.connect(globalThis.__MONGO_URI__)
    db = client.db('content-read-route-test')
    server = Hapi.server()
    server.decorate('request', 'db', () => db, { apply: true })
    server.route(content)
    await server.initialize()
  })

  beforeEach(async () => {
    await db.dropDatabase()
    await prepareContentVersions(db)
    await prepareContentItems(db)
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
    await client.close()
  })

  async function version(id, items, { active = true } = {}) {
    await createContentVersion(db, { id, source: 'import' })
    await insertMediaFiles(db, id, [
      {
        path: 'media/images/hero.png',
        key: heroKey,
        contentType: 'image/png',
        size: 17
      },
      {
        path: 'media/images/logo.svg',
        key: logoKey,
        contentType: 'image/svg+xml',
        size: 30
      }
    ])
    await insertContentItems(db, id, items)
    await completeContentVersion(db, id)
    if (active) {
      await activateContentVersion(db, id, { switchedBy: 'import' })
    }
  }

  const get = async (url) => {
    const response = await server.inject({ url })
    return { status: response.statusCode, body: JSON.parse(response.payload) }
  }

  const home = {
    version: 'v1',
    kind: 'page',
    key: 'home',
    path: '/',
    data: madeUpItems()[0].data,
    media: {
      'media/images/hero.png': `/${heroKey}`,
      'media/images/logo.svg': `/${logoKey}`
    }
  }

  describe('GET /content/items/{kind}', () => {
    test('lists the items of a kind in order, each with its media', async () => {
      const items = madeUpItems()
      items[0].order = 1
      items[1].order = 0
      await version('v1', items)

      const { status, body } = await get('/content/items/page')

      expect(status).toBe(200)
      expect(body.version).toBe('v1')
      expect(body.items.map(({ key }) => key)).toEqual(['about', 'home'])
      expect(body.items[1]).toEqual({ ...home, order: 1 })
      expect(body.items[0].media).toEqual({})
    })

    test('an empty list for a kind with no items', async () => {
      await version('v1', madeUpItems().slice(0, 2))

      expect(await get('/content/items/oldAddress')).toEqual({
        status: 200,
        body: { version: 'v1', items: [] }
      })
    })

    test('400 for a kind that does not exist', async () => {
      await version('v1', madeUpItems())

      expect((await get('/content/items/poster')).status).toBe(400)
    })

    test('404 when no version is active', async () => {
      expect((await get('/content/items/page')).status).toBe(404)
    })
  })

  describe('GET /content/items/{kind}/{key}', () => {
    test('gives one item with its media', async () => {
      await version('v1', madeUpItems())

      expect(await get('/content/items/page/home')).toEqual({
        status: 200,
        body: home
      })
    })

    test('404 for an item not in the active version', async () => {
      await version('v1', madeUpItems())
      await version('v2', [madeUpItems()[1]], { active: false })

      expect((await get('/content/items/page/missing')).status).toBe(404)
      expect((await get('/content/items/page/about')).body.version).toBe('v1')
    })

    test('400 for a key that cannot exist', async () => {
      expect((await get('/content/items/page/Not_A_Key')).status).toBe(400)
    })
  })

  describe('GET /content/paths/{path}', () => {
    beforeEach(async () => {
      const items = madeUpItems()
      items[1].path = '/about/team'
      items[2].data = { from: '/about-us', to: '/about/team' }
      await version('v1', items)
    })

    test('the empty address is the home page', async () => {
      expect(await get('/content/paths/')).toEqual({ status: 200, body: home })
      expect((await get('/content/paths')).body.key).toBe('home')
    })

    test('finds a page by its address, as segments or URL-encoded', async () => {
      expect((await get('/content/paths/about/team')).body.key).toBe('about')
      expect((await get('/content/paths/about%2Fteam')).body.key).toBe('about')
    })

    test('gives the current address for an old one', async () => {
      expect(await get('/content/paths/about-us')).toEqual({
        status: 200,
        body: { redirectTo: '/about/team' }
      })
    })

    test.each([
      ['an unknown address', 'nowhere'],
      ['an address no page could have', 'About%20Us'],
      ['a climbing address', '..%2F..%2Fetc']
    ])('404 for %s', async (_, path) => {
      expect((await get(`/content/paths/${path}`)).status).toBe(404)
    })
  })

  describe('GET /content/media/{path}', () => {
    test('says where a media path of the active version is stored', async () => {
      await version('v1', madeUpItems())

      expect(await get('/content/media/media/images/hero.png')).toEqual({
        status: 200,
        body: {
          path: 'media/images/hero.png',
          key: heroKey,
          contentType: 'image/png',
          size: 17
        }
      })
      expect(
        (await get('/content/media/media%2Fimages%2Flogo.svg')).body.key
      ).toBe(logoKey)
    })

    test.each([
      ['a path the version does not have', 'media/images/other.png'],
      ['a path outside media/', 'items.json'],
      ['a climbing path', 'media/..%2F..%2Fitems.json']
    ])('404 for %s', async (_, path) => {
      await version('v1', madeUpItems())

      expect((await get(`/content/media/${path}`)).status).toBe(404)
    })

    test('404 when no version is active', async () => {
      expect((await get('/content/media/media/images/hero.png')).status).toBe(
        404
      )
    })
  })

  describe('GET /content/view', () => {
    const about = {
      version: 'v1',
      kind: 'page',
      key: 'about',
      path: '/about',
      data: madeUpPage('about').data,
      media: {}
    }
    const oldAddress = {
      version: 'v1',
      kind: 'oldAddress',
      key: 'about-us',
      data: { from: '/about-us', to: '/about' },
      media: {}
    }

    test('gives a page, named items and whole kinds from the active version', async () => {
      await version('v1', madeUpItems())

      const { status, body } = await get(
        '/content/view?path=%2F&item=page%2Fabout&item=page%2Fmissing&kind=oldAddress&kind=area'
      )

      expect(status).toBe(200)
      expect(body).toEqual({
        version: { id: 'v1', contentDate: expect.any(String) },
        page: home,
        items: { 'page/about': about },
        kinds: { oldAddress: [oldAddress], area: [] }
      })
    })

    test('gives named items alone, without an address', async () => {
      await version('v1', madeUpItems())

      const { status, body } = await get('/content/view?item=page%2Fhome')

      expect(status).toBe(200)
      expect(body.items).toEqual({ 'page/home': home })
      expect(body.page).toBeUndefined()
      expect(body.kinds).toEqual({})
    })

    test('answers an old address with its current one, and nothing else', async () => {
      await version('v1', madeUpItems())

      const { status, body } = await get(
        '/content/view?path=%2Fabout-us&kind=page'
      )

      expect(status).toBe(200)
      expect(body).toEqual({
        version: { id: 'v1', contentDate: expect.any(String) },
        redirectTo: '/about'
      })
    })

    test('reads every part from the active version only', async () => {
      await version('v1', madeUpItems())
      await version('v2', [madeUpItems('A newer home page')[0]], {
        active: false
      })

      const { body } = await get('/content/view?path=%2F&kind=page')

      expect(body.version.id).toBe('v1')
      expect(body.page.data.text.heading).toBe('A made-up home page')
      expect(body.kinds.page.map((item) => item.version)).toEqual(['v1', 'v1'])
    })

    test.each([
      ['an unknown address', '/content/view?path=%2Fnot-a-page'],
      ['an address no page could have', '/content/view?path=not%20a%20path'],
      ['no active version', '/content/view?item=page%2Fhome']
    ])('404 for %s', async (name, url) => {
      if (name !== 'no active version') await version('v1', madeUpItems())

      expect((await get(url)).status).toBe(404)
    })

    test.each([
      ['nothing asked for', '/content/view'],
      ['an unknown kind', '/content/view?kind=nonsense'],
      ['a named item of an unknown kind', '/content/view?item=nonsense%2Fhome'],
      ['a named item without a key', '/content/view?item=page'],
      ['a named item with a bad key', '/content/view?item=page%2FHome%20Page'],
      ['a repeated kind', '/content/view?kind=page&kind=page'],
      [
        'too many named items',
        `/content/view?${Array.from({ length: 21 }, (_, i) => `item=page%2Fp${i}`).join('&')}`
      ]
    ])('400 for %s', async (_, url) => {
      await version('v1', madeUpItems())

      expect((await get(url)).status).toBe(400)
    })
  })
})
