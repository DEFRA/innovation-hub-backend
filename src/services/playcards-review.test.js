import { readFile } from 'node:fs/promises'
import { audit } from '@defra/cdp-auditing'
import { MongoClient } from 'mongodb'
import { LockManager } from 'mongo-locks'

import {
  PlaycardRefused,
  addressFor,
  approvePlaycard,
  cardEvents,
  createPlaycardIndexes,
  discardChange,
  findDrawing,
  listDrawings,
  listPlaces,
  listViews,
  nextNumber,
  placePlaycard,
  returnPlaycard,
  saveFields,
  sendPlaycard,
  setHidden,
  startChange,
  startPlaycard
} from './playcards.js'
import {
  addOrganisation,
  createOrganisationIndexes,
  setPersonOrganisation
} from './organisations.js'
import { seedFixtures } from './seed-fixtures.js'
import { prepareContentItems } from './content-items.js'
import {
  findActiveContentVersion,
  prepareContentVersions
} from './content-versions.js'
import { switchAuthoringOn } from './authoring-switch.js'
import { publishCards } from './publishing.js'
import { fieldsFromItem } from '#/content/card-fields.js'
import { roles } from '#/plugins/user-token.js'

vi.mock('@defra/cdp-auditing', () => ({ audit: vi.fn() }))

// Made-up people and content only
const person = (oid, name, ...personRoles) => ({
  oid,
  name,
  roles: personRoles
})
const author = person('author-1', 'Test Author', roles.author)
const editor = person('editor-1', 'Test Editor', roles.editor)
const admin = person('admin-1', 'Test Admin', roles.admin)

const { items: fixtureItems } = JSON.parse(
  await readFile(
    new URL('../fixtures/content/items.json', import.meta.url),
    'utf8'
  )
)
const wholeCard = {
  ...fieldsFromItem(
    fixtureItems.find(({ key }) => key === 'made-up-plain').data
  ).fields,
  title: 'A made-up new card'
}
const drawing = 'media/images/placeholder-icon.svg'

describe('reviewing cards', () => {
  let client
  let db
  let locker
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
  const mediaStore = {
    putMediaFile: vi.fn(async () => ({ written: true })),
    deleteKeys: vi.fn(async () => {})
  }

  beforeAll(async () => {
    client = await MongoClient.connect(globalThis.__MONGO_URI__)
    db = client.db('playcards-review-test')
  })

  beforeEach(async () => {
    audit.mockClear()
    await db.dropDatabase()
    await prepareContentVersions(db)
    await prepareContentItems(db)
    await createOrganisationIndexes(db)
    await createPlaycardIndexes(db)
    locker = new LockManager(db.collection('mongo-locks'))
    await seedFixtures({ db, locker, logger, mediaStore })
    await db
      .collection('people')
      .insertMany(
        [author, editor, admin].map(({ oid, name }) => ({ _id: oid, name }))
      )
    const { id } = await addOrganisation(db, { name: 'Made-up Ltd' })
    await setPersonOrganisation(db, author.oid, id)
  })

  afterAll(async () => {
    await client.close()
  })

  const refusal = async (work) => {
    try {
      await work()
    } catch (error) {
      expect(error).toBeInstanceOf(PlaycardRefused)
      return error
    }
    throw new Error('Expected a refusal')
  }
  const publishing = () => ({ logger, locker, mediaStore })
  const switchOn = () =>
    switchAuthoringOn(db, { locker, logger, oid: admin.oid })

  async function sentCard() {
    const card = await startPlaycard(db, author)
    const saved = await saveFields(db, author, card.id, {
      revision: card.revision,
      fields: wholeCard
    })
    return sendPlaycard(db, author, card.id, { revision: saved.revision })
  }

  const place = (card, where = {}, who = editor) =>
    placePlaycard(
      db,
      who,
      card.id,
      {
        revision: card.revision,
        area: 'made-up-wild',
        illustration: drawing,
        ...where
      },
      publishing()
    )
  const approve = (card, who = editor) =>
    approvePlaycard(db, who, card.id, { revision: card.revision }, publishing())

  describe('returning', () => {
    test('sends the card back with the comments, kept in its history, for its author to change and send again', async () => {
      const sent = await sentCard()

      const returned = await returnPlaycard(db, editor, sent.id, {
        revision: sent.revision,
        comments: 'Made-up comments.'
      })

      expect(returned.status).toBe('returned')
      const [latest] = await cardEvents(db, author, sent.id)
      expect(latest).toMatchObject({
        action: 'returned',
        comments: 'Made-up comments.'
      })
      const changed = await saveFields(db, author, sent.id, {
        revision: returned.revision,
        fields: { roleNote: 'A changed made-up line.' }
      })
      expect(
        (
          await sendPlaycard(db, author, sent.id, {
            revision: changed.revision
          })
        ).status
      ).toBe('submitted')
    })

    test('only a sent card', async () => {
      const draft = await startPlaycard(db, author)

      const error = await refusal(() =>
        returnPlaycard(db, editor, draft.id, {
          revision: draft.revision,
          comments: 'Made up.'
        })
      )

      expect(error.statusCode).toBe(409)
    })
  })

  test('an editor may correct a sent card’s wording; its author may not', async () => {
    const sent = await sentCard()

    const corrected = await saveFields(db, editor, sent.id, {
      revision: sent.revision,
      fields: { title: 'A corrected made-up title' }
    })

    expect(corrected.fields.title).toBe('A corrected made-up title')
    expect(corrected.status).toBe('submitted')
    expect(
      (
        await refusal(() =>
          saveFields(db, author, sent.id, {
            revision: corrected.revision,
            fields: { title: 'Made up' }
          })
        )
      ).statusCode
    ).toBe(409)
  })

  describe('placing', () => {
    test('a sent card takes the role its area gives, and its drawing', async () => {
      const sent = await sentCard()

      const placed = await place(sent, {
        area: 'made-up-area',
        group: 1,
        position: 0
      })

      expect(placed.placement).toEqual({
        area: 'made-up-area',
        role: 'basic',
        group: 1,
        position: 0
      })
      expect(placed.illustration).toBe(drawing)
    })

    test.each([
      [{ area: 'made-up-sequence' }, 'area', /its layout is fixed$/],
      [{ area: 'no-such-area' }, 'area', 'Choose an area of the pack'],
      [
        { illustration: 'media/images/not-a-drawing.svg' },
        'illustration',
        'Choose one of the pack’s drawings'
      ]
    ])('refuses %o', async (where, field, message) => {
      const sent = await sentCard()

      const error = await refusal(() => place(sent, where))

      expect(error.statusCode).toBe(400)
      expect(error.problems).toEqual([
        { field, message: expect.stringMatching(message) }
      ])
    })
  })

  describe('approving', () => {
    test('publishes the card with the next free number and its own address', async () => {
      await switchOn()
      const placed = await place(await sentCard())

      const approved = await approve(placed)

      expect(approved).toMatchObject({
        status: 'published',
        number: 16,
        path: '/experiment/16-a-made-up-new-card',
        publishedAt: expect.any(Date)
      })
      const active = await findActiveContentVersion(db)
      const item = await db
        .collection('contentItems')
        .findOne({ versionId: active.id, path: approved.path })
      expect(item.data).toMatchObject({
        id: 16,
        area: 'made-up-wild',
        role: 'wildcard',
        title: 'A made-up new card'
      })
      const [latest] = await cardEvents(db, author, placed.id)
      expect(latest).toMatchObject({
        action: 'approved',
        versionId: active.id
      })
    })

    test('is refused until card writing is switched on', async () => {
      const placed = await place(await sentCard())

      const error = await refusal(() => approve(placed))

      expect(error.statusCode).toBe(409)
      expect(error.message).toMatch(/^Card writing is not switched on yet/)
    })

    test('is refused until the card is placed and drawn', async () => {
      await switchOn()
      const sent = await sentCard()

      const error = await refusal(() => approve(sent))

      expect(error.statusCode).toBe(400)
      expect(error.problems.map(({ field }) => field)).toEqual([
        'placement',
        'illustration'
      ])
    })

    test('is refused when the place has gone since it was chosen', async () => {
      await switchOn()
      const placed = await place(await sentCard(), {
        area: 'made-up-hub'
      })
      // Five more flavours, published, fill the hub's eight
      const flavour = await db.collection('playcards').findOne({ number: 7 })
      await publishCards(db, {
        ...publishing(),
        oid: editor.oid,
        cardId: flavour._id,
        cardsAs: (stored) => [
          ...stored,
          ...[201, 202, 203, 204, 205].map((number) => ({
            ...flavour,
            _id: `made-up-${number}`,
            number,
            path: `/experiment/made-up-${number}`
          }))
        ]
      })

      const error = await refusal(() => approve(placed))

      expect(error.statusCode).toBe(400)
      expect(error.message).toMatch(/already shows 8 flavours/)
    })

    test('only a sent card', async () => {
      await switchOn()
      const draft = await startPlaycard(db, author)

      expect((await refusal(() => approve(draft))).statusCode).toBe(409)
    })
  })

  describe('a change', () => {
    async function publishedCard() {
      await switchOn()
      return approve(await place(await sentCard()))
    }
    const activeItem = async (path) => {
      const active = await findActiveContentVersion(db)
      return db
        .collection('contentItems')
        .findOne({ versionId: active.id, path })
    }

    test('is written and sent as a new card is, while readers keep the published card, then replaces it at the same address', async () => {
      const published = await publishedCard()

      const started = await startChange(db, author, published.id, {
        revision: published.revision
      })
      expect(started).toMatchObject({
        status: 'published',
        change: { status: 'draft' },
        fields: { title: 'A made-up new card' }
      })
      const saved = await saveFields(db, author, published.id, {
        revision: started.revision,
        fields: { title: 'A made-up card renamed' }
      })
      const sent = await sendPlaycard(db, author, published.id, {
        revision: saved.revision
      })
      expect(sent.change.status).toBe('submitted')
      expect((await activeItem(published.path)).data.title).toBe(
        'A made-up new card'
      )

      const approved = await approve(sent)

      expect(approved).toMatchObject({
        status: 'published',
        change: null,
        number: published.number,
        path: published.path,
        fields: { title: 'A made-up card renamed' }
      })
      expect((await activeItem(published.path)).data.title).toBe(
        'A made-up card renamed'
      )
      expect(
        (await cardEvents(db, author, published.id)).map(({ action }) => action)
      ).toEqual([
        'approved',
        'sent',
        // A second save within the hour is not recorded again
        'change-started',
        'approved',
        'placed',
        'sent',
        'saved',
        'started'
      ])
    })

    test('can be returned to its author with comments, the published card unchanged', async () => {
      const published = await publishedCard()
      const started = await startChange(db, author, published.id, {
        revision: published.revision
      })
      const sent = await sendPlaycard(db, author, published.id, {
        revision: started.revision
      })

      const returned = await returnPlaycard(db, editor, published.id, {
        revision: sent.revision,
        comments: 'Made-up comments.'
      })

      expect(returned).toMatchObject({
        status: 'published',
        change: { status: 'returned' }
      })
    })

    test('of a card with a diagram, keeping it, is sent and approved', async () => {
      await switchOn()
      const card = await db.collection('playcards').findOne({ number: 12 })
      expect(card.fields.explore.howItCouldWork).toContain('[[diagram:')

      const started = await startChange(db, editor, card._id, {
        revision: card.revision
      })
      const saved = await saveFields(db, editor, card._id, {
        revision: started.revision,
        fields: {
          explore: {
            ...card.fields.explore,
            hypothesis: 'A made-up hypothesis'
          }
        }
      })
      const sent = await sendPlaycard(db, editor, card._id, {
        revision: saved.revision
      })
      const approved = await approve(sent)

      expect(approved.change).toBeNull()
      const active = await findActiveContentVersion(db)
      const item = await db
        .collection('contentItems')
        .findOne({ versionId: active.id, 'data.id': 12 })
      expect(JSON.stringify(item.data.explore.howItCouldWork)).toContain(
        '"type":"diagram"'
      )
    })

    test('one at a time, of a published card only', async () => {
      const published = await publishedCard()
      const started = await startChange(db, author, published.id, {
        revision: published.revision
      })

      const twice = await refusal(() =>
        startChange(db, editor, published.id, { revision: started.revision })
      )
      expect(twice.statusCode).toBe(409)
      expect(twice.message).toMatch(/already being written/)

      const draft = await startPlaycard(db, author)
      const unpublished = await refusal(() =>
        startChange(db, author, draft.id, { revision: draft.revision })
      )
      expect(unpublished.statusCode).toBe(409)
    })

    test('refuses a stale revision', async () => {
      const published = await publishedCard()

      const error = await refusal(() =>
        startChange(db, author, published.id, {
          revision: published.revision - 1
        })
      )

      expect(error.stale).toBe(true)
    })

    test('can be discarded by its author, or an editor, the published card unchanged', async () => {
      const published = await publishedCard()
      const started = await startChange(db, author, published.id, {
        revision: published.revision
      })
      const saved = await saveFields(db, author, published.id, {
        revision: started.revision,
        fields: { title: 'A made-up card renamed' }
      })

      const discarded = await discardChange(db, author, published.id, {
        revision: saved.revision
      })

      expect(discarded).toMatchObject({
        status: 'published',
        change: null,
        fields: { title: 'A made-up new card' }
      })
      expect((await activeItem(published.path)).data.title).toBe(
        'A made-up new card'
      )
      // The save is not recorded: one was, within the hour, when the card was written
      expect(
        (await cardEvents(db, author, published.id))
          .slice(0, 2)
          .map(({ action }) => action)
      ).toEqual(['change-discarded', 'change-started'])
      expect(audit).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'playcard-change-discarded',
          cardId: published.id
        })
      )

      // An editor may discard one too, and the card can be changed again
      const again = await startChange(db, author, published.id, {
        revision: discarded.revision
      })
      const byEditor = await discardChange(db, editor, published.id, {
        revision: again.revision
      })
      expect(byEditor.change).toBeNull()
    })

    test('cannot be discarded while it is with an editor, nor when there is none', async () => {
      const published = await publishedCard()

      const none = await refusal(() =>
        discardChange(db, author, published.id, {
          revision: published.revision
        })
      )
      expect(none.statusCode).toBe(409)

      const started = await startChange(db, author, published.id, {
        revision: published.revision
      })
      const sent = await sendPlaycard(db, author, published.id, {
        revision: started.revision
      })
      for (const person of [author, editor]) {
        const withEditor = await refusal(() =>
          discardChange(db, person, published.id, { revision: sent.revision })
        )
        expect(withEditor.statusCode).toBe(409)
      }

      const stale = await refusal(() =>
        discardChange(db, author, published.id, {
          revision: sent.revision - 1
        })
      )
      expect(stale.statusCode).toBe(409)
    })

    test('of a card carried in from the pack, is started by an editor, not an author', async () => {
      await switchOn()
      const carried = await db.collection('playcards').findOne({ number: 13 })

      const refused = await refusal(() =>
        startChange(db, author, carried._id, { revision: carried.revision })
      )
      const started = await startChange(db, editor, carried._id, {
        revision: carried.revision
      })

      expect(refused.statusCode).toBe(404)
      expect(started.change.status).toBe('draft')
    })
  })

  describe('the pack’s other views', () => {
    const activeItem = async (kind, key) => {
      const active = await findActiveContentVersion(db)
      return db
        .collection('contentItems')
        .findOne({ versionId: active.id, kind, key })
    }

    test('lists the inspiration lanes with their people, and the ideas a card can connect to', async () => {
      const views = await listViews(db)

      expect(views.people[0]).toEqual({
        key: 'made-up-area',
        name: expect.any(String),
        people: [expect.any(String), expect.any(String)]
      })
      expect(views.ideas.map(({ number }) => number)).toEqual([
        1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15
      ])
    })

    test('a new card joins the lanes and connects to the ideas chosen, once approved', async () => {
      await switchOn()
      const placed = await place(await sentCard(), {
        people: ['made-up-wild'],
        connected: [12, 1]
      })
      expect(placed.placement).toMatchObject({
        people: ['made-up-wild'],
        connected: [12, 1]
      })

      const approved = await approve(placed)

      expect(
        (await activeItem('inspirationLane', 'made-up-wild')).data.ideas
      ).toEqual([13, approved.number])
      const item = await activeItem(
        'experiment',
        approved.path.split('/').pop()
      )
      expect(item.data.connectedIdeas.inPack).toEqual([
        { idea: 12, title: 'A made-up made up basic' },
        { idea: 1, title: 'A made-up curated experiment' }
      ])
    })

    test('a published card placed again leaves the lanes not chosen, keeping its own words for ideas still connected', async () => {
      await switchOn()
      const card = await db.collection('playcards').findOne({ number: 13 })

      await place(
        { id: card._id, revision: card.revision },
        { area: 'made-up-wild', people: [], connected: [1, 2] }
      )

      expect(
        (await activeItem('inspirationLane', 'made-up-wild')).data.ideas
      ).toEqual([])
      const item = await activeItem('experiment', 'made-up-wild-card')
      expect(item.data.connectedIdeas.inPack.map(({ idea }) => idea)).toEqual([
        1, 2
      ])
    })

    test('refuses people or ideas the pack does not have', async () => {
      const sent = await sentCard()

      const error = await refusal(() =>
        place(sent, { people: ['no-such-lane'], connected: [998] })
      )

      expect(error.problems.map(({ field }) => field)).toEqual([
        'people',
        'connected'
      ])
    })
  })

  describe('hiding', () => {
    const activeItems = async () => {
      const active = await findActiveContentVersion(db)
      return db
        .collection('contentItems')
        .find({ versionId: active.id })
        .toArray()
    }
    const hide = (card, hidden = true, who = editor) =>
      setHidden(
        db,
        who,
        card._id ?? card.id,
        { revision: card.revision, hidden },
        publishing()
      )

    test('publishes a version without the card and its entry; showing it puts both back, at the same address', async () => {
      await switchOn()
      const card = await db.collection('playcards').findOne({ number: 12 })
      const area = (items) =>
        items
          .find(({ kind, key }) => kind === 'area' && key === 'made-up-area')
          .data.groups[0].entries.map(({ idea }) => idea)

      const hidden = await hide(card)
      const without = await activeItems()

      expect(hidden).toMatchObject({ hidden: true, number: 12 })
      expect(without.some(({ data }) => data.id === 12)).toBe(false)
      expect(area(without)).toEqual([1, 15, undefined])

      const shown = await hide(hidden, false, admin)
      const back = await activeItems()

      expect(shown).toMatchObject({ hidden: false, path: card.path })
      expect(back.find(({ data }) => data.id === 12).path).toBe(card.path)
      expect(area(back)).toEqual([1, 12, 15, undefined])
      expect(
        (await cardEvents(db, editor, card._id)).map(({ action }) => action)
      ).toEqual(expect.arrayContaining(['hidden', 'shown']))
      expect(audit).toHaveBeenCalledWith(
        expect.objectContaining({ event: 'playcard-hidden' })
      )
    })

    test('keeps an old address that leads to the card, for it to lead there again', async () => {
      await switchOn()
      const card = await db.collection('playcards').findOne({ number: 13 })
      const active = await findActiveContentVersion(db)
      await db.collection('contentItems').insertOne({
        versionId: active.id,
        kind: 'oldAddress',
        key: 'made-up-old-address',
        data: { from: '/made-up-old-address', to: card.path }
      })

      const hidden = await hide(card)

      expect(hidden.hidden).toBe(true)
      expect(
        (await activeItems()).some(
          ({ key, data }) =>
            key === 'made-up-old-address' && data.to === card.path
        )
      ).toBe(true)
    })

    test('only a published card, once, from the current revision', async () => {
      await switchOn()
      const card = await db.collection('playcards').findOne({ number: 13 })
      const sent = await sentCard()

      expect((await refusal(() => hide(sent))).statusCode).toBe(409)
      expect((await refusal(() => hide(card, false))).message).toBe(
        'This card is already shown'
      )
      expect(
        (await refusal(() => hide({ ...card, revision: card.revision + 1 })))
          .stale
      ).toBe(true)
    })
  })

  describe('a published card', () => {
    test('placed again, is published at once in its new place', async () => {
      await switchOn()
      const card = await db.collection('playcards').findOne({ number: 13 })

      const placed = await place(
        { id: card._id, revision: card.revision },
        { area: 'made-up-area', group: 0, position: 0 }
      )

      expect(placed.placement).toMatchObject({
        area: 'made-up-area',
        role: 'basic'
      })
      const active = await findActiveContentVersion(db)
      const item = await db
        .collection('contentItems')
        .findOne({ versionId: active.id, 'data.id': 13 })
      expect(item.data.area).toBe('made-up-area')
    })
  })

  test('lists the pack’s drawings, with the cards that use each', async () => {
    const drawings = await listDrawings(db)

    expect(drawings).toContainEqual({
      path: drawing,
      address: expect.stringMatching(/^\/media\//),
      usedBy: expect.arrayContaining([{ number: 1, title: expect.any(String) }])
    })
  })

  test('finds a drawing by its file name, and nothing else', async () => {
    const [{ address }] = await listDrawings(db)
    const name = address.split('/').pop()
    const hero = await db
      .collection('mediaFiles')
      .findOne({ path: 'media/images/placeholder-hero.svg' })

    expect(await findDrawing(db, name)).toEqual({ key: `media/${name}` })
    expect(await findDrawing(db, hero.key.split('/').pop())).toBeNull()
  })

  test('lists where each area takes a new card', async () => {
    const places = await listPlaces(db)

    expect(
      places.map(({ area, role, refused }) => [area, role ?? refused])
    ).toEqual([
      ['made-up-sequence', expect.stringMatching(/fixed$/)],
      ['made-up-hub', 'flavour'],
      ['made-up-stages', expect.stringMatching(/fixed$/)],
      ['made-up-area', 'basic'],
      ['made-up-wild', 'wildcard']
    ])
  })
})

describe('numbers and addresses', () => {
  test('the next number is one more than any the items or cards use', () => {
    const items = [
      { kind: 'experiment', data: { id: 4 } },
      { kind: 'originalExperiment', data: { id: 40 } },
      {
        kind: 'area',
        data: { groups: [{ entries: [{ idea: 41 }, { title: 'New' }] }] }
      }
    ]

    expect(nextNumber(items, [{ number: 12 }])).toBe(42)
    expect(nextNumber(items, [{ number: 50 }])).toBe(51)
  })

  test('the pack has 999 at most', () => {
    expect(() => nextNumber([], [{ number: 999 }])).toThrow(
      'The pack has no idea numbers left'
    )
  })

  test.each([
    [7, 'A Made-up Card!', '/experiment/07-a-made-up-card'],
    [101, 'Café — crème', '/experiment/101-cafe-creme'],
    [8, '???', '/experiment/08']
  ])('card %i, “%s”, is at %s', (number, title, path) => {
    expect(addressFor(number, title)).toBe(path)
  })

  test('an address another page has gets a suffix', () => {
    expect(addressFor(7, 'Made up', new Set(['/experiment/07-made-up']))).toBe(
      '/experiment/07-made-up-2'
    )
  })
})
