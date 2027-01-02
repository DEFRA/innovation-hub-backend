import { MongoClient } from 'mongodb'
import { LockManager } from 'mongo-locks'

import {
  FilterRefused,
  addValue,
  createFilterIndexes,
  listFilters,
  moveValue,
  startFilters,
  updateValue,
  valueProblems,
  valuesInUse
} from './filters.js'
import { switchAuthoringOn } from './authoring-switch.js'
import { prepareContentItems } from './content-items.js'
import { prepareContentVersions } from './content-versions.js'
import { createPlaycardIndexes } from './playcards.js'
import { seedFixtures } from './seed-fixtures.js'

vi.mock('@defra/cdp-auditing', () => ({ audit: vi.fn() }))

describe('#filters', () => {
  let client
  let db
  let locker
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }

  beforeAll(async () => {
    client = await MongoClient.connect(globalThis.__MONGO_URI__)
    db = client.db('filters-test')
  })

  beforeEach(async () => {
    await db.dropDatabase()
    await createFilterIndexes(db)
    locker = new LockManager(db.collection('mongo-locks'))
  })

  afterAll(async () => {
    await client.close()
  })

  const add = (name, filter = 'group') => addValue(db, filter, { name })
  const names = async (filter) =>
    (await listFilters(db))
      .find((each) => each.filter === filter)
      .values.map(({ name }) => name)

  describe('keeping a list', () => {
    test('a new value goes last, with a key in words', async () => {
      await add('Made-up Floods')
      const added = await add(' Made-up Farms & Café’s ')

      expect(added).toEqual({
        key: 'made-up-farms-cafes',
        name: 'Made-up Farms & Café’s',
        retired: false
      })
      expect(await names('group')).toEqual([
        'Made-up Floods',
        'Made-up Farms & Café’s'
      ])
    })

    test('a name is refused if the list has it, whatever its case, but not another list', async () => {
      await add('Made-up')

      await expect(add('MADE-UP')).rejects.toEqual(
        new FilterRefused('The list already has MADE-UP', 409)
      )
      await expect(add('Made-up', 'theme')).resolves.toMatchObject({
        key: 'made-up'
      })
    })

    test.each([
      ['None', 'none-2'],
      ['!!!', 'value']
    ])('%s has a key that can be used', async (name, key) => {
      expect(await add(name)).toMatchObject({ key })
    })

    test('two names with the same words have different keys', async () => {
      await add('Made up')
      expect(await add('Made-up')).toMatchObject({ key: 'made-up-2' })
    })

    test('a rename keeps the key, and may not take another value’s name', async () => {
      await add('First')
      await add('Second')

      expect(
        await updateValue(db, 'group', 'first', { name: 'Third' })
      ).toEqual({ key: 'first', name: 'Third', retired: false })
      await expect(
        updateValue(db, 'group', 'first', { name: 'second' })
      ).rejects.toThrow('The list already has second')
      expect(await updateValue(db, 'theme', 'first', { name: 'x' })).toBeNull()
    })

    test('a retired value is no longer in use, until it is brought back', async () => {
      await add('First')
      await updateValue(db, 'group', 'first', { retired: true })

      expect((await valuesInUse(db)).group).toEqual([])
      expect(await names('group')).toEqual(['First'])

      await updateValue(db, 'group', 'first', { retired: false })
      expect((await valuesInUse(db)).group).toHaveLength(1)
    })

    test('a value moves up and down, and stays at the ends', async () => {
      for (const name of ['A', 'B', 'C']) await add(name)

      await moveValue(db, 'group', 'c', 'up')
      expect(await names('group')).toEqual(['A', 'C', 'B'])
      await moveValue(db, 'group', 'a', 'down')
      expect(await names('group')).toEqual(['C', 'A', 'B'])
      await moveValue(db, 'group', 'c', 'up')
      await moveValue(db, 'group', 'b', 'down')
      expect(await names('group')).toEqual(['C', 'A', 'B'])
      expect(await moveValue(db, 'group', 'missing', 'up')).toBeNull()
    })

    test('a card’s new value must be in use, but it may keep a retired one', async () => {
      await add('First')
      await updateValue(db, 'group', 'first', { retired: true })
      const chosen = { group: ['first'], theme: [], mission: [], status: [] }

      expect(await valueProblems(db, chosen)).toEqual([
        { field: 'group', message: 'Choose from the list' }
      ])
      expect(await valueProblems(db, chosen, { group: ['first'] })).toEqual([])
    })
  })

  describe('starting from the pack', () => {
    const start = () => startFilters(db, { locker, logger })
    const switchOn = () =>
      switchAuthoringOn(db, { locker, logger, oid: 'admin-1' })
    const valuesOf = async (number) =>
      (await db.collection('playcards').findOne({ number })).values

    beforeEach(async () => {
      await prepareContentVersions(db)
      await prepareContentItems(db)
      await createPlaycardIndexes(db)
      await seedFixtures({
        db,
        locker,
        logger,
        mediaStore: { putMediaFile: async () => ({ written: true }) }
      })
    })

    test('waits for card writing to be switched on', async () => {
      await start()

      expect(await names('status')).toEqual([])
    })

    test('fills the lists, and leaves delivery groups to the admins', async () => {
      await switchOn()
      await start()

      expect(await names('group')).toEqual([])
      expect(await names('theme')).toEqual([
        'A made-up first theme',
        'A made-up second theme',
        'A made-up third theme'
      ])
      expect(await names('mission')).toHaveLength(6)
      expect(await names('status')).toEqual(['New', 'Assessed', 'Set aside'])
    })

    test('gives each card what the pack holds for it (FR-016)', async () => {
      await switchOn()
      await start()

      // Assessed, with two missions
      expect(await valuesOf(1)).toEqual({
        group: [],
        theme: ['a-made-up-first-theme'],
        mission: ['made-up-mission-1', 'made-up-mission-2'],
        status: ['assessed']
      })
      // Both assessed and set aside: set aside
      expect(await valuesOf(7)).toMatchObject({ status: ['set-aside'] })
      // Neither
      expect(await valuesOf(15)).toEqual({
        group: [],
        theme: [],
        mission: [],
        status: ['new']
      })
    })

    test('never touches a card’s own values, and runs once', async () => {
      await switchOn()
      const own = { group: [], theme: [], mission: [], status: [] }
      await db
        .collection('playcards')
        .updateOne({ number: 1 }, { $set: { values: own } })
      await start()
      expect(await valuesOf(1)).toEqual(own)

      await updateValue(db, 'theme', 'a-made-up-first-theme', { name: 'New' })
      await db
        .collection('playcards')
        .updateOne({ number: 3 }, { $unset: { values: '' } })
      await start()
      expect(await names('theme')).toHaveLength(3)
      expect(await valuesOf(3)).toBeUndefined()
    })

    test('uses a value an admin had already added by that name', async () => {
      await add('made-up mission 1', 'mission')
      await switchOn()
      await start()

      expect(await names('mission')).toHaveLength(6)
      expect((await valuesOf(1)).mission[0]).toBe('made-up-mission-1')
    })

    test('counts the published cards with each value', async () => {
      await switchOn()
      await start()

      const themes = (await listFilters(db)).find(
        ({ filter }) => filter === 'theme'
      )
      expect(themes.values.map(({ cards }) => cards)).toEqual([3, 1, 2])
    })

    test('leaves it to another instance already doing it', async () => {
      await switchOn()
      await startFilters(db, { locker: { lock: async () => null }, logger })

      expect(await names('status')).toEqual([])
    })
  })
})
