import Hapi from '@hapi/hapi'
import { audit } from '@defra/cdp-auditing'
import { MongoClient } from 'mongodb'
import { LockManager } from 'mongo-locks'

import { findAnIdea } from './find-an-idea.js'
import { roles, userToken } from './user-token.js'
import { failAction } from '#/common/helpers/fail-action.js'
import { playcards } from '#/routes/playcards.js'
import { switchAuthoringOn } from '#/services/authoring-switch.js'
import { prepareContentItems } from '#/services/content-items.js'
import { prepareContentVersions } from '#/services/content-versions.js'
import { createPlaycardIndexes } from '#/services/playcards.js'
import { seedFixtures } from '#/services/seed-fixtures.js'
import {
  audience,
  issuer,
  makeToken,
  startJwksServer,
  userTokenHeader
} from '#/common/test-helpers/user-tokens.js'

vi.mock('@defra/cdp-auditing', () => ({ audit: vi.fn() }))

const editorOid = '00000000-0000-4000-8000-000000000001'
const as = (...personRoles) =>
  userTokenHeader(makeToken({ roles: personRoles }))
const none = { group: [], theme: [], mission: [], status: [] }

describe('"Find an idea"', () => {
  let client
  let db
  let jwks
  let locker
  let server
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }

  async function start({ enabled = true } = {}) {
    server = Hapi.server({
      routes: { validate: { options: { abortEarly: false }, failAction } }
    })
    await server.register([
      {
        // Stands in for the mongodb plugin, which this plugin depends on
        plugin: {
          name: 'mongodb',
          register(srv) {
            srv.decorate('server', 'db', db)
            srv.decorate('server', 'locker', locker)
            srv.decorate('server', 'logger', logger)
            srv.decorate('request', 'db', () => db, { apply: true })
          }
        }
      },
      {
        plugin: userToken.plugin,
        options: { issuer, audience, jwksUri: jwks.jwksUri }
      },
      { plugin: findAnIdea.plugin, options: { enabled } }
    ])
    server.route(playcards)
    await server.initialize()
  }

  beforeAll(async () => {
    client = await MongoClient.connect(globalThis.__MONGO_URI__)
    db = client.db('find-an-idea-test')
    jwks = await startJwksServer()
  })

  beforeEach(async () => {
    audit.mockClear()
    logger.error.mockClear()
    await db.dropDatabase()
    locker = new LockManager(db.collection('mongo-locks'))
    await prepareContentVersions(db)
    await prepareContentItems(db)
    await createPlaycardIndexes(db)
    await seedFixtures({
      db,
      locker,
      logger,
      mediaStore: { putMediaFile: async () => ({ written: true }) }
    })
    await db
      .collection('people')
      .insertOne({ _id: editorOid, name: 'Test Editor' })
  })

  afterEach(() => server.stop({ timeout: 0 }))

  afterAll(async () => {
    await jwks.server.stop({ timeout: 0 })
    await client.close()
  })

  const switchOn = () =>
    switchAuthoringOn(db, { locker, logger, oid: 'admin-1' })
  const call = (method, url, role, payload) =>
    server.inject({ method, url, payload, headers: as(role) })
  const find = async (query = '') => {
    const response = await call('GET', `/ideas${query}`, roles.reader)
    expect(response.statusCode).toBe(200)
    return response.result
  }
  const numbers = ({ ideas }) => ideas.map(({ number }) => number)
  const cardOf = (number) => db.collection('playcards').findOne({ number })

  describe('switched off', () => {
    test.each([
      ['GET', '/ideas', roles.reader],
      ['GET', '/filters', roles.admin],
      ['GET', '/playcards/without/theme', roles.editor]
    ])('%s %s does not exist', async (method, url, role) => {
      await switchOn()
      await start({ enabled: false })

      expect((await call(method, url, role)).statusCode).toBe(404)
      expect(await db.collection('filterValues').countDocuments()).toBe(0)
    })
  })

  test('the service still starts if the lists cannot be', async () => {
    await switchOn()
    const lock = locker.lock
    locker.lock = async () => {
      throw new Error('no lock')
    }
    await start()
    locker.lock = lock

    expect(logger.error).toHaveBeenCalled()
    expect((await find()).total).toBe(15)
  })

  describe('GET /ideas', () => {
    test('before card writing is on, lists every card, with no filters', async () => {
      await start()
      const result = await find()

      expect(numbers(result)).toEqual([...Array(15).keys()].map((i) => i + 1))
      expect(result).toMatchObject({ total: 15, filters: [], ignored: 0 })
    })

    test('gives each card’s words, page, area and values, and no more', async () => {
      await switchOn()
      await start()
      const [first] = (await find()).ideas

      expect(first).toEqual({
        number: 1,
        title: expect.any(String),
        description: 'Made up for trying the service locally.',
        path: '/experiment/a-made-up-curated-experiment',
        area: { key: 'made-up-area', name: expect.any(String) },
        values: {
          group: [],
          theme: ['A made-up first theme'],
          mission: ['Made-up mission 1', 'Made-up mission 2'],
          status: ['Assessed']
        }
      })
    })

    test('searches and filters, with a value once or more', async () => {
      await switchOn()
      await start()

      expect(numbers(await find('?q=UNLOCKED'))).toEqual([4, 5])
      expect(numbers(await find('?theme=a-made-up-first-theme'))).toEqual([
        1, 3, 8
      ])
      expect(
        numbers(
          await find(
            '?theme=a-made-up-first-theme&theme=a-made-up-second-theme&status=assessed'
          )
        )
      ).toEqual([1, 3, 4])
      expect(await find('?theme=not-a-theme')).toMatchObject({
        ignored: 1,
        total: 15
      })
    })

    test('follows the active version: a card it leaves out is not found', async () => {
      await switchOn()
      await start()
      await db
        .collection('contentItems')
        .deleteOne({ kind: 'experiment', 'data.id': 1 })

      expect(numbers(await find())).not.toContain(1)
      expect((await find()).total).toBe(14)
    })

    test('a retired value is neither a filter nor shown', async () => {
      await switchOn()
      await start()
      await call('PUT', '/filters/status/values/assessed', roles.admin, {
        retired: true
      })
      const result = await find()

      expect(result.ideas[0].values.status).toEqual([])
      expect(
        result.filters
          .find(({ filter }) => filter === 'status')
          .values.map(({ name }) => name)
      ).toEqual(['New', 'Set aside'])
      expect((await find('?status=assessed')).ignored).toBe(1)
    })

    test('needs the reader role, and refuses what no page sends', async () => {
      await start()

      expect((await server.inject('/ideas')).statusCode).toBe(401)
      expect((await call('GET', '/ideas', roles.author)).statusCode).toBe(403)
      expect(
        (await call('GET', `/ideas?q=${'a'.repeat(101)}`, roles.reader))
          .statusCode
      ).toBe(400)
      expect(
        (await call('GET', '/ideas?theme=NOT%20A%20KEY', roles.reader))
          .statusCode
      ).toBe(400)
    })

    test('says so when no version is active', async () => {
      await db.collection('contentState').deleteMany({})
      await start()

      expect((await call('GET', '/ideas', roles.reader)).statusCode).toBe(404)
    })
  })

  describe('the lists', () => {
    beforeEach(() => start())

    test('an admin adds, renames, moves and retires a value, each audited', async () => {
      const added = await call('POST', '/filters/group/values', roles.admin, {
        name: 'Made-up group'
      })
      expect(added.statusCode).toBe(201)
      const url = '/filters/group/values/made-up-group'

      for (const change of [
        { name: 'Renamed' },
        { move: 'up' },
        { retired: true }
      ]) {
        expect((await call('PUT', url, roles.admin, change)).statusCode).toBe(
          200
        )
      }

      const listed = await call('GET', '/filters', roles.editor)
      expect(listed.result[0]).toEqual({
        filter: 'group',
        values: [
          { key: 'made-up-group', name: 'Renamed', retired: true, cards: 0 }
        ]
      })
      expect(
        audit.mock.calls.map(([{ event, change }]) => [event, change])
      ).toEqual([
        ['filter-value-added', undefined],
        ['filter-value-changed', 'name'],
        ['filter-value-changed', 'move'],
        ['filter-value-changed', 'retired']
      ])
    })

    test('refuses a name taken or missing, two changes at once, and no such value', async () => {
      const add = (name) =>
        call('POST', '/filters/group/values', roles.admin, { name })
      const change = (key, payload) =>
        call('PUT', `/filters/group/values/${key}`, roles.admin, payload)
      await add('Made up')

      const taken = await add('made UP')
      expect(taken.statusCode).toBe(409)
      expect(taken.result.message).toBe('The list already has made UP')
      expect((await add(' ')).statusCode).toBe(400)
      expect(
        (await change('made-up', { name: 'x', retired: true })).statusCode
      ).toBe(400)
      expect((await change('missing', { name: 'x' })).statusCode).toBe(404)
      expect(
        (
          await call('POST', '/filters/other/values', roles.admin, {
            name: 'x'
          })
        ).statusCode
      ).toBe(400)
    })

    test.each([roles.reader, roles.author, roles.editor])(
      '%s cannot change them',
      async (role) => {
        expect(
          (await call('POST', '/filters/group/values', role, { name: 'x' }))
            .statusCode
        ).toBe(403)
      }
    )
  })

  describe('a card’s values', () => {
    beforeEach(async () => {
      await switchOn()
      await start()
    })

    const set = async (number, values, role = roles.editor) => {
      const { _id, revision } = await cardOf(number)
      return call('PUT', `/playcards/${_id}/values`, role, {
        revision,
        ...none,
        ...values
      })
    }

    test('an editor sets them on a published card, and readers find it at once', async () => {
      const before = await cardOf(15)
      const response = await set(15, {
        theme: ['a-made-up-second-theme'],
        mission: ['made-up-mission-3', 'made-up-mission-1']
      })

      expect(response.statusCode).toBe(200)
      expect(response.result.values).toEqual({
        ...none,
        theme: ['a-made-up-second-theme'],
        mission: ['made-up-mission-3', 'made-up-mission-1']
      })
      expect(numbers(await find('?theme=a-made-up-second-theme'))).toEqual([
        4, 15
      ])

      // Nothing else changed, and nothing was published
      const { values, revision, updatedAt, ...after } = await cardOf(15)
      expect(before).toMatchObject(after)
      expect(await db.collection('contentVersions').countDocuments()).toBe(1)
    })

    test('the change is in the card’s history, with who and when (FR-017)', async () => {
      const { _id } = await cardOf(15)
      await set(15, { status: ['new'] })
      const history = await call(
        'GET',
        `/playcards/${_id}/events`,
        roles.editor
      )

      expect(history.result[0]).toMatchObject({
        action: 'values-set',
        who: 'Test Editor',
        at: expect.any(Date)
      })
    })

    test('refuses a value not in its list, and an older copy', async () => {
      const unknown = await set(15, { theme: ['made-up-mission-1'] })
      expect(unknown.statusCode).toBe(400)
      expect(unknown.result.problems).toEqual([
        { field: 'theme', message: 'Choose from the list' }
      ])

      const old = await set(15, { revision: 99 })
      expect(old.statusCode).toBe(409)
      expect(old.result.stale).toBe(true)
    })

    test.each([
      ['three missions', { mission: ['a', 'b', 'c'] }],
      ['two statuses', { status: ['new', 'assessed'] }],
      ['one twice', { theme: ['a', 'a'] }]
    ])('refuses %s', async (_what, values) => {
      expect((await set(15, values)).statusCode).toBe(400)
    })

    test.each([roles.reader, roles.author, roles.admin])(
      '%s cannot set them (FR-015)',
      async (role) => {
        expect((await set(15, {}, role)).statusCode).toBe(403)
      }
    )

    test('not on a draft', async () => {
      await db
        .collection('playcards')
        .updateOne({ number: 15 }, { $set: { status: 'draft' } })

      expect((await set(15, {})).statusCode).toBe(409)
    })

    test('lists the published cards without a value, retired ones counting as none', async () => {
      const without = async (filter) =>
        (
          await call('GET', `/playcards/without/${filter}`, roles.editor)
        ).result.map(({ number }) => number)

      expect(await without('status')).toEqual([])
      expect(await without('theme')).toEqual([2, 5, 6, 9, 10, 11, 12, 13, 15])

      await call(
        'PUT',
        '/filters/theme/values/a-made-up-second-theme',
        roles.admin,
        { retired: true }
      )
      expect(await without('theme')).toContain(4)
    })
  })
})
