import { readFile } from 'node:fs/promises'
import { audit } from '@defra/cdp-auditing'
import { MongoClient } from 'mongodb'

import {
  PlaycardRefused,
  cardEvents,
  createPlaycardIndexes,
  deletePlaycard,
  getPlaycard,
  listPlaycards,
  previewView,
  saveFields,
  sendPlaycard,
  startPlaycard
} from './playcards.js'
import {
  addOrganisation,
  createOrganisationIndexes,
  setPersonOrganisation
} from './organisations.js'
import { fieldsFromItem, newCardKept } from '#/content/card-fields.js'
import {
  insertContentItems,
  insertMediaFiles,
  prepareContentItems
} from './content-items.js'
import {
  activateContentVersion,
  completeContentVersion,
  createContentVersion,
  prepareContentVersions
} from './content-versions.js'
import { roles } from '#/plugins/user-token.js'

vi.mock('@defra/cdp-auditing', () => ({ audit: vi.fn() }))

const person = (oid, name, ...personRoles) => ({
  oid,
  name,
  roles: personRoles
})
const author = person('author-1', 'Test Author', roles.author)
const otherAuthor = person('author-2', 'Other Author', roles.author)
const editor = person('editor-1', 'Test Editor', roles.editor)
const admin = person('admin-1', 'Test Admin', roles.admin)

const at = (minutes) => new Date(Date.UTC(2026, 0, 1, 9, minutes))

// A whole card's fields: the made-up plain card's, as the form shows them
const plainCard = JSON.parse(
  await readFile(
    new URL('../fixtures/content/items.json', import.meta.url),
    'utf8'
  )
).items.find(({ key }) => key === 'made-up-plain')
const wholeCard = fieldsFromItem(plainCard.data).fields

describe('#playcards', () => {
  let client
  let db
  let organisation

  beforeAll(async () => {
    client = await MongoClient.connect(globalThis.__MONGO_URI__)
    db = client.db('playcards-test')
  })

  beforeEach(async () => {
    audit.mockClear()
    await db.dropDatabase()
    await createOrganisationIndexes(db)
    await createPlaycardIndexes(db)
    await db.collection('people').insertMany(
      [author, otherAuthor, editor, admin].map(({ oid, name }) => ({
        _id: oid,
        name
      }))
    )
    organisation = await addOrganisation(db, { name: 'Made-up Ltd' })
    for (const { oid } of [author, otherAuthor, editor]) {
      await setPersonOrganisation(db, oid, organisation.id)
    }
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

  const started = (who = author, minutes = 0) =>
    startPlaycard(db, who, { now: at(minutes) })

  const sentCard = async () => {
    const card = await started()
    const saved = await saveFields(
      db,
      author,
      card.id,
      { revision: card.revision, fields: wholeCard },
      { now: at(1) }
    )
    return sendPlaycard(
      db,
      author,
      card.id,
      { revision: saved.revision },
      { now: at(2) }
    )
  }

  describe('starting a card', () => {
    test('starts a draft of the plain layout, with the author’s organisation', async () => {
      const card = await started()

      expect(card).toMatchObject({
        status: 'draft',
        change: null,
        title: null,
        fields: {},
        kept: [],
        revision: 1,
        authorName: 'Test Author',
        organisation: 'Made-up Ltd',
        missing: expect.arrayContaining(['title', 'problem', 'theIdea'])
      })
      expect(card.needed).toEqual(card.missing)
      expect(card.sections[0]).toMatchObject({
        key: 'about',
        fields: [
          expect.objectContaining({ path: 'title', limit: 80 }),
          expect.anything()
        ]
      })
      expect(
        await db.collection('playcards').findOne({ _id: card.id })
      ).toMatchObject({ kept: newCardKept(), authorOid: 'author-1' })
      expect(audit).toHaveBeenCalledWith({
        event: 'playcard-started',
        service: 'backend',
        oid: 'author-1',
        cardId: card.id
      })
    })

    test('asks an author with no organisation to choose one first', async () => {
      await db
        .collection('people')
        .updateOne({ _id: 'author-1' }, { $unset: { organisationId: '' } })

      const refused = await refusal(() => started())

      expect(refused.message).toBe(
        'Choose your organisation before you start a card'
      )
      expect(refused.statusCode).toBe(409)
    })
  })

  describe('saving fields', () => {
    test('saves some fields, keeping the rest, and raises the revision', async () => {
      const card = await started()
      const first = await saveFields(db, author, card.id, {
        revision: 1,
        fields: { title: 'A made-up card', explore: { hypothesis: 'If so.' } }
      })
      const second = await saveFields(db, author, card.id, {
        revision: 2,
        fields: { explore: { caution: 'A made-up caution.' } }
      })

      expect(first.revision).toBe(2)
      expect(second).toMatchObject({
        title: 'A made-up card',
        revision: 3,
        fields: {
          title: 'A made-up card',
          explore: { hypothesis: 'If so.', caution: 'A made-up caution.' }
        }
      })
      expect(second.missing).not.toContain('title')
      expect(second.missing).not.toContain('explore.hypothesis')
    })

    test('refuses a copy older than the card, saving nothing', async () => {
      const card = await started()
      await saveFields(db, author, card.id, {
        revision: 1,
        fields: { title: 'First' }
      })

      const refused = await refusal(() =>
        saveFields(db, editor, card.id, {
          revision: 1,
          fields: { title: 'Second' }
        })
      )

      expect(refused).toMatchObject({ statusCode: 409, stale: true })
      expect((await getPlaycard(db, author, card.id)).title).toBe('First')
    })

    test('refuses a field with a problem, saying which, and saves nothing', async () => {
      const card = await started()

      const refused = await refusal(() =>
        saveFields(db, author, card.id, {
          revision: 1,
          fields: { title: 'x'.repeat(200), roleNote: 'Fine.' }
        })
      )

      expect(refused.statusCode).toBe(400)
      expect(refused.problems).toEqual([
        {
          field: 'title',
          message: expect.stringMatching(/characters or fewer$/)
        }
      ])
      expect((await getPlaycard(db, author, card.id)).revision).toBe(1)
    })

    test('refuses a field the form does not have', async () => {
      const card = await started()

      const refused = await refusal(() =>
        saveFields(db, author, card.id, {
          revision: 1,
          fields: { title: 'Fine', meta: { standalone: false } }
        })
      )

      expect(refused.problems).toEqual([
        { field: 'meta.standalone', message: 'The card has no such field' }
      ])
    })

    test('records a person’s saves at most once an hour in the history', async () => {
      const card = await started()
      const save = (revision, minutes) =>
        saveFields(
          db,
          author,
          card.id,
          { revision, fields: { title: `Title ${revision}` } },
          { now: at(minutes) }
        )
      await save(1, 1)
      await save(2, 30)
      await save(3, 62)

      expect(
        (await cardEvents(db, author, card.id)).map(({ action }) => action)
      ).toEqual(['saved', 'saved', 'started'])
      expect(
        audit.mock.calls.filter(([e]) => e.event === 'playcard-saved')
      ).toHaveLength(3)
    })

    test('saves a published card’s change, leaving the published fields as they are', async () => {
      const { insertedId } = await db.collection('playcards').insertOne({
        _id: '00000000-0000-4000-8000-0000000000c1',
        status: 'published',
        fields: { title: 'Published' },
        change: {
          status: 'draft',
          fields: { title: 'Published' },
          startedAt: at(0)
        },
        kept: newCardKept(),
        authorOid: 'author-1',
        organisationId: organisation.id,
        revision: 4,
        createdAt: at(0),
        updatedAt: at(0)
      })

      const saved = await saveFields(db, author, insertedId, {
        revision: 4,
        fields: { title: 'Changed' }
      })

      expect(saved).toMatchObject({
        status: 'published',
        change: { status: 'draft' },
        title: 'Changed',
        fields: { title: 'Changed' }
      })
      expect(
        await db.collection('playcards').findOne({ _id: insertedId })
      ).toMatchObject({ fields: { title: 'Published' } })
    })

    test('refuses a published card with no change', async () => {
      const { insertedId } = await db.collection('playcards').insertOne({
        _id: '00000000-0000-4000-8000-0000000000c2',
        status: 'published',
        fields: {},
        kept: newCardKept(),
        authorOid: 'author-1',
        revision: 1
      })

      const refused = await refusal(() =>
        saveFields(db, author, insertedId, { revision: 1, fields: {} })
      )

      expect(refused.message).toBe(
        'This card is published. Start a change to edit it'
      )
    })
  })

  describe('sending', () => {
    test('refuses while needed fields are blank, naming each', async () => {
      const card = await started()

      const refused = await refusal(() =>
        sendPlaycard(db, author, card.id, { revision: 1 })
      )

      expect(refused.statusCode).toBe(400)
      expect(refused.problems).toEqual(
        expect.arrayContaining([
          { field: 'title', message: expect.any(String) },
          { field: 'explore.hypothesis', message: expect.any(String) }
        ])
      )
    })

    test('sends a whole card, which then cannot be changed until returned', async () => {
      const sent = await sentCard()

      expect(sent).toMatchObject({
        status: 'submitted',
        submittedAt: at(2),
        missing: []
      })
      const refused = await refusal(() =>
        saveFields(db, author, sent.id, {
          revision: sent.revision,
          fields: { title: 'Later' }
        })
      )
      expect(refused.message).toBe(
        'This card has been sent for review, so it cannot be changed until an editor returns it'
      )
    })
  })

  describe('who may work on a card', () => {
    test('another author cannot see or change it, as if there were none', async () => {
      const card = await started()

      for (const work of [
        () => getPlaycard(db, otherAuthor, card.id),
        () => saveFields(db, otherAuthor, card.id, { revision: 1, fields: {} }),
        () => deletePlaycard(db, otherAuthor, card.id, { revision: 1 }),
        () => cardEvents(db, otherAuthor, card.id)
      ]) {
        expect(await refusal(work)).toMatchObject({
          statusCode: 404,
          message: 'There is no such card'
        })
      }
    })

    test('an editor can see and change any card', async () => {
      const card = await started()

      const saved = await saveFields(db, editor, card.id, {
        revision: 1,
        fields: { title: 'Edited' }
      })

      expect(saved.title).toBe('Edited')
    })
  })

  describe('listing', () => {
    test('an author lists their own, an editor all or theirs', async () => {
      await started(author, 1)
      await started(otherAuthor, 2)
      await started(editor, 3)

      const authors = async (who, query) =>
        (await listPlaycards(db, who, query)).map(
          ({ authorName }) => authorName
        )

      expect(await authors(author)).toEqual(['Test Author'])
      expect(await authors(editor)).toEqual([
        'Test Editor',
        'Other Author',
        'Test Author'
      ])
      expect(await authors(editor, { author: 'me' })).toEqual(['Test Editor'])
    })

    test('lists sent cards oldest first, a change by its own status', async () => {
      const sent = await sentCard()
      await db.collection('playcards').insertOne({
        _id: '00000000-0000-4000-8000-0000000000c3',
        status: 'published',
        fields: { title: 'Published' },
        change: { status: 'submitted', fields: { title: 'Changed' } },
        kept: newCardKept(),
        authorOid: 'author-2',
        organisationId: organisation.id,
        revision: 2,
        submittedAt: at(5),
        updatedAt: at(5)
      })
      await started(otherAuthor, 9)

      const list = await listPlaycards(db, editor, { status: 'submitted' })

      expect(list.map(({ id }) => id)).toEqual([
        sent.id,
        '00000000-0000-4000-8000-0000000000c3'
      ])
      expect(list[1]).toMatchObject({
        title: 'Changed',
        status: 'published',
        change: { status: 'submitted' },
        organisation: 'Made-up Ltd'
      })
    })
  })

  describe('deleting', () => {
    test('deletes a draft, keeping its history for editors and admins', async () => {
      const card = await started()

      await deletePlaycard(db, author, card.id, { revision: 1 }, { now: at(3) })

      expect(await db.collection('playcards').countDocuments()).toBe(0)
      expect(
        (await cardEvents(db, admin, card.id)).map(({ action, who }) => [
          action,
          who
        ])
      ).toEqual([
        ['deleted', 'Test Author'],
        ['started', 'Test Author']
      ])
      expect(
        (await refusal(() => cardEvents(db, author, card.id))).statusCode
      ).toBe(404)
    })

    test.each([
      ['a sent card', 'submitted', 'This card has been sent for review'],
      ['a published card', 'published', 'A published card cannot be deleted']
    ])('refuses %s', async (_what, status, message) => {
      const card = await started()
      await db
        .collection('playcards')
        .updateOne({ _id: card.id }, { $set: { status } })

      const refused = await refusal(() =>
        deletePlaycard(db, author, card.id, { revision: 1 })
      )

      expect(refused.statusCode).toBe(409)
      expect(refused.message).toMatch(message)
    })

    test('refuses an older copy', async () => {
      const card = await started()
      await saveFields(db, author, card.id, {
        revision: 1,
        fields: { title: 'Saved' }
      })

      expect(
        await refusal(() =>
          deletePlaycard(db, author, card.id, { revision: 1 })
        )
      ).toMatchObject({ statusCode: 409, stale: true })
    })
  })

  describe('the preview', () => {
    const experimentItem = (key, order) => ({
      kind: 'experiment',
      key,
      path: `/experiment/${key}`,
      order,
      data: { id: order, area: 'made-up-area', title: `Made-up ${key}` }
    })

    async function activeVersion() {
      await prepareContentVersions(db)
      await prepareContentItems(db)
      await createContentVersion(db, { id: 'v1', source: 'fixture' })
      await insertContentItems(db, 'v1', [
        experimentItem('first', 1),
        experimentItem('third', 3),
        { kind: 'page', key: 'layout', data: { text: { note: 'Made up' } } }
      ])
      await insertMediaFiles(db, 'v1', [
        {
          path: 'media/images/made-up.svg',
          key: 'media/aa.svg',
          contentType: 'image/svg+xml',
          size: 100
        }
      ])
      await completeContentVersion(db, 'v1')
      await activateContentVersion(db, 'v1', { switchedBy: 'seed' })
    }

    const query = {
      named: [{ kind: 'page', key: 'layout' }],
      kinds: ['experiment']
    }

    test('shows a draft as its page, with what review adds left blank', async () => {
      await activeVersion()
      const card = await started()
      await saveFields(db, author, card.id, {
        revision: 1,
        fields: { title: 'A made-up card' }
      })

      const view = await previewView(db, author, card.id, query)

      expect(view.preview).toBe(true)
      expect(view.items['page/layout'].data.text.note).toBe('Made up')
      expect(view.page).toMatchObject({
        kind: 'experiment',
        key: `preview-${card.id}`,
        path: `/preview/cards/${card.id}`,
        data: {
          title: 'A made-up card',
          roleNote: 'A line about the card: not written yet',
          id: null,
          area: null,
          role: 'basic',
          example: { illustration: null }
        },
        media: {}
      })
      expect(view.kinds.experiment.map(({ key }) => key)).toEqual([
        `preview-${card.id}`,
        'first',
        'third'
      ])
    })

    test('a placed card takes its place among the experiments, with its drawing', async () => {
      await activeVersion()
      const card = await started()
      await db.collection('playcards').updateOne(
        { _id: card.id },
        {
          $set: {
            placement: { area: 'made-up-area', role: 'basic', position: 2 },
            illustration: 'media/images/made-up.svg'
          }
        }
      )

      const view = await previewView(db, editor, card.id, query)

      expect(view.page.data).toMatchObject({
        area: 'made-up-area',
        example: { illustration: 'media/images/made-up.svg' }
      })
      expect(view.page.media).toEqual({
        'media/images/made-up.svg': '/media/aa.svg'
      })
      expect(view.kinds.experiment.map(({ key }) => key)).toEqual([
        'first',
        `preview-${card.id}`,
        'third'
      ])
    })

    test('answers nothing when no version is active, and refuses another author', async () => {
      const card = await started()

      expect(await previewView(db, author, card.id, query)).toBeNull()
      expect(
        (await refusal(() => previewView(db, otherAuthor, card.id, query)))
          .statusCode
      ).toBe(404)
    })
  })
})
