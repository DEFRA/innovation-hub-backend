import { MongoClient } from 'mongodb'
import { LockManager } from 'mongo-locks'

import { seedFixtures } from './seed-fixtures.js'
import { prepareContentItems } from './content-items.js'
import {
  contentLock,
  findActiveContentVersion,
  listContentVersions,
  switchContentVersion,
  prepareContentVersions
} from './content-versions.js'
import { createPlaycardIndexes } from './playcards.js'
import {
  authoringState,
  isAuthoringOn,
  switchAuthoringOn
} from './authoring-switch.js'
import { PublishRefused, publishCards } from './publishing.js'
import { newCardKept } from '#/content/card-fields.js'

// Made-up content only: the fixture package, and a made-up admin
const adminOid = '00000000-0000-4000-8000-000000000002'

function fakeMediaStore() {
  return {
    putMediaFile: vi.fn(async () => ({ written: true })),
    deleteKeys: vi.fn(async () => {})
  }
}

/** A new card, approved and placed, as approving will give it to the publish. */
const approved = {
  _id: '00000000-0000-4000-8000-0000000000c1',
  status: 'published',
  hidden: false,
  number: 101,
  path: '/experiment/a-made-up-new-card',
  illustration: 'media/images/placeholder-hero.svg',
  placement: { area: 'made-up-wild', role: 'wildcard' },
  fields: {
    title: 'A made-up new card',
    roleNote: 'A made-up line about it.',
    problem: 'A made-up problem.',
    theIdea: 'A made-up idea.',
    example: { scene: 'A made-up scene.' },
    smallestExperiment: { first: 'Try a made-up thing.' },
    connectedIdeas: { defraWork: ['Made-up work'] },
    meta: { standaloneNote: 'It stands alone.' },
    value: {
      whereNote: 'Made-up places.',
      who: 'Made-up people.',
      what: 'Made-up things.',
      howMuch: 'A made-up amount.',
      stats: [{ figure: '42', label: 'made-up figures' }]
    },
    explore: { hypothesis: 'A made-up hypothesis.' },
    evidence: { who: 'Made-up people said so.' }
  },
  kept: newCardKept()
}

describe('the switch and publishing', () => {
  let client
  let db
  let locker
  let mediaStore
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }

  beforeAll(async () => {
    client = await MongoClient.connect(globalThis.__MONGO_URI__)
    db = client.db('publishing-test')
  })

  beforeEach(async () => {
    await db.dropDatabase()
    await prepareContentVersions(db)
    await prepareContentItems(db)
    await createPlaycardIndexes(db)
    locker = new LockManager(db.collection('mongo-locks'))
    mediaStore = fakeMediaStore()
    await seedFixtures({ db, locker, logger, mediaStore })
  })

  afterAll(async () => {
    await client.close()
  })

  const switchOn = () =>
    switchAuthoringOn(db, { locker, logger, oid: adminOid })
  const publish = (options) =>
    publishCards(db, {
      locker,
      logger,
      mediaStore,
      oid: adminOid,
      cardId: approved._id,
      ...options
    })
  const activeItems = async () => {
    const { id } = await findActiveContentVersion(db)
    return db
      .collection('contentItems')
      .find({ versionId: id }, { projection: { _id: 0, versionId: 0 } })
      .toArray()
  }

  describe('switching card writing on', () => {
    test('carries each experiment in as a published card with no author, once', async () => {
      expect(await authoringState(db)).toEqual({ on: false })

      const state = await switchOn()

      expect(state).toEqual({
        on: true,
        since: expect.any(Date),
        by: { oid: adminOid, name: null }
      })
      const cards = await db
        .collection('playcards')
        .find()
        .sort({ number: 1 })
        .toArray()
      expect(cards).toHaveLength(15)
      expect(cards[0]).toMatchObject({
        status: 'published',
        number: 1,
        path: '/experiment/a-made-up-curated-experiment',
        placement: {
          area: 'made-up-area',
          role: 'basic',
          group: 0,
          position: 0
        },
        revision: 1
      })
      expect(cards[0].authorOid).toBeUndefined()
      expect(cards.find(({ number }) => number === 7).placement).toEqual({
        area: 'made-up-hub',
        role: 'flavour',
        position: 1,
        people: [],
        connected: [1]
      })
      // The lanes of the inspiration page that name it, as they are
      expect(
        cards.find(({ number }) => number === 13).placement.people
      ).toEqual(['made-up-wild'])
      expect(
        await db
          .collection('playcardEvents')
          .countDocuments({ action: 'carried-in' })
      ).toBe(15)

      await expect(switchOn()).rejects.toMatchObject({
        statusCode: 409,
        message: 'Card writing is already switched on'
      })
    })

    test('a switch that stopped part way finishes when tried again', async () => {
      await switchOn()
      await db.collection('contentState').deleteOne({ _id: 'authoring' })
      await db.collection('playcards').deleteOne({ number: 3 })

      await switchOn()

      expect(await db.collection('playcards').countDocuments()).toBe(15)
      expect(await isAuthoringOn(db)).toBe(true)
    })

    test('waits for an import to finish', async () => {
      const importLock = await locker.lock(contentLock)

      await expect(switchOn()).rejects.toMatchObject({ statusCode: 409 })
      expect(await isAuthoringOn(db)).toBe(false)
      await importLock.free()
    })
  })

  describe('publishing', () => {
    test('the carried-in cards publish the same items as the version they came from', async () => {
      const before = await activeItems()
      await switchOn()

      const versionId = await publish()

      expect((await findActiveContentVersion(db)).id).toBe(versionId)
      const byKey = (a, b) =>
        `${a.kind}/${a.key}`.localeCompare(`${b.kind}/${b.key}`)
      expect((await activeItems()).sort(byKey)).toEqual(before.sort(byKey))
    })

    test('publishes a new card as a version of its own, saying who and which card', async () => {
      await switchOn()
      const then = vi.fn()

      const versionId = await publish({
        cardsAs: (cards) => [...cards, approved],
        then
      })

      expect(then).toHaveBeenCalledWith(versionId, expect.any(Object))
      const card = (await activeItems()).find(
        ({ key }) => key === 'a-made-up-new-card'
      )
      expect(card).toMatchObject({
        kind: 'experiment',
        path: '/experiment/a-made-up-new-card',
        order: 2,
        data: { id: 101, area: 'made-up-wild', role: 'wildcard' }
      })
      const [newest] = await listContentVersions(db)
      expect(newest).toMatchObject({
        id: versionId,
        source: 'publish',
        active: true,
        publishedBy: { oid: adminOid },
        cardId: approved._id
      })
      // It shares the active version's media
      expect(mediaStore.putMediaFile).toHaveBeenCalledTimes(3)
    })

    test('an admin undoes a publish by switching back to the version before', async () => {
      await switchOn()
      const before = (await findActiveContentVersion(db)).id
      await publish({ cardsAs: (cards) => [...cards, approved] })

      await switchContentVersion(db, before, { locker, logger, oid: adminOid })

      expect((await findActiveContentVersion(db)).id).toBe(before)
      expect(
        (await activeItems()).find(({ key }) => key === 'a-made-up-new-card')
      ).toBeUndefined()
    })

    test('changes nothing for readers when the step it is for fails', async () => {
      await switchOn()
      const before = (await findActiveContentVersion(db)).id

      await expect(
        publish({
          cardsAs: (cards) => [...cards, approved],
          then: async () => {
            throw new Error('A made-up failure')
          }
        })
      ).rejects.toThrow('A made-up failure')

      expect((await findActiveContentVersion(db)).id).toBe(before)
      expect(
        await db
          .collection('contentVersions')
          .countDocuments({ status: 'failed' })
      ).toBe(1)
    })

    test('refuses a version that fails the checks, with the problems', async () => {
      await switchOn()
      const before = (await findActiveContentVersion(db)).id

      const error = await publish({
        cardsAs: (cards) => [
          ...cards,
          { ...approved, illustration: 'media/illustrations/not-there.svg' }
        ]
      }).catch((e) => e)

      expect(error).toBeInstanceOf(PublishRefused)
      expect(error.statusCode).toBe(400)
      expect(error.problems).toEqual([
        expect.objectContaining({
          code: 'MEDIA_MISSING',
          message:
            'media/illustrations/not-there.svg is not in the content version'
        })
      ])
      expect((await findActiveContentVersion(db)).id).toBe(before)
    })

    test('waits for an import or another publish to finish', async () => {
      await switchOn()
      const importLock = await locker.lock(contentLock)

      await expect(publish()).rejects.toMatchObject({ statusCode: 409 })
      await importLock.free()
    })
  })
})
