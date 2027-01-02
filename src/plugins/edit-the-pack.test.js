import { Readable } from 'node:stream'
import { createWriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import Hapi from '@hapi/hapi'
import { audit } from '@defra/cdp-auditing'
import { MongoClient } from 'mongodb'
import { LockManager } from 'mongo-locks'

import { editThePack } from './edit-the-pack.js'
import { roles, userToken } from './user-token.js'
import { failAction } from '#/common/helpers/fail-action.js'
import { checkPackage, openZipPackage } from '#/content/package.js'
import { content } from '#/routes/content.js'
import { playcards } from '#/routes/playcards.js'
import { switchAuthoringOn } from '#/services/authoring-switch.js'
import { createImport } from '#/services/content-imports.js'
import { prepareContentItems } from '#/services/content-items.js'
import {
  prepareContentVersions,
  removeOldContentVersions
} from '#/services/content-versions.js'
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

// The bucket and the uploader, in memory
const stored = new Map()
const mediaStore = {
  putMediaFile: async ({ key, contents }) => {
    stored.set(key, contents)
    return { written: true }
  },
  readPackage: async (key) =>
    Readable.from([stored.get(key)], { objectMode: false }),
  readMediaFile: async (key) =>
    Readable.from([stored.get(key)], { objectMode: false }),
  deleteKeys: async (keys) => keys.forEach((key) => stored.delete(key))
}
const uploader = { initiate: vi.fn(), getStatus: vi.fn() }
vi.mock('#/common/helpers/media-store.js', async (original) => ({
  ...(await original()),
  getMediaStore: () => mediaStore
}))
vi.mock('#/common/helpers/uploader.js', async (original) => ({
  ...(await original()),
  getUploader: () => uploader
}))

const editorOid = '00000000-0000-4000-8000-000000000001'
const otherOid = '00000000-0000-4000-8000-000000000002'
const as = (role, oid = editorOid) =>
  userTokenHeader(makeToken({ oid, roles: [roles.reader, role] }))
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAYAAAC56t6BAAAAC0lEQVR4nGNgQAcAABIAAXfx4zMAAAAASUVORK5CYII=',
  'base64'
)

describe('Editing the rest of the pack', () => {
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
        plugin: {
          name: 'mongodb',
          register(srv) {
            srv.decorate('server', 'db', db)
            srv.decorate('server', 'logger', logger)
            srv.decorate('request', 'logger', logger)
            srv.decorate('request', 'db', () => db, { apply: true })
            srv.decorate('request', 'locker', () => locker, { apply: true })
          }
        }
      },
      {
        plugin: userToken.plugin,
        options: { issuer, audience, jwksUri: jwks.jwksUri }
      },
      { plugin: editThePack.plugin, options: { enabled } }
    ])
    server.route([...content, ...playcards])
    await server.initialize()
  }

  const call = (method, url, payload, headers = as(roles.editor)) =>
    server.inject({ method, url, payload, headers })
  const get = (url, headers) => call('GET', url, undefined, headers)
  const switchOn = () =>
    call('POST', '/content/editing', undefined, as(roles.admin))

  beforeAll(async () => {
    client = await MongoClient.connect(globalThis.__MONGO_URI__)
    db = client.db('edit-the-pack-test')
    jwks = await startJwksServer()
  })

  beforeEach(async () => {
    audit.mockClear()
    logger.error.mockClear()
    stored.clear()
    await db.dropDatabase()
    locker = new LockManager(db.collection('mongo-locks'))
    await prepareContentVersions(db)
    await prepareContentItems(db)
    await createPlaycardIndexes(db)
    await seedFixtures({ db, locker, logger, mediaStore })
    await switchAuthoringOn(db, { locker, logger, oid: 'an-admin' })
    await db
      .collection('people')
      .insertOne({ _id: editorOid, name: 'Test Editor' })
    await start()
  })

  afterEach(() => server.stop({ timeout: 0 }))
  afterAll(async () => {
    await client.close()
    await jwks.server.stop({ timeout: 0 })
  })

  const activeItem = async (kind, key) =>
    (await get(`/content/items/${kind}/${key}`)).result
  const first = async (kind) =>
    (await get(`/pack/entries?kind=${kind}`)).result[0].entries[0]
  const open = async ({ kind, key }) =>
    (await get(`/pack/entries/${kind}/${key}`)).result
  const urlOf = ({ kind, key }) => `/pack/entries/${kind}/${key}`
  /** Saves as a page opened just now would, unless told which form it had `seen`. */
  const save = async (entry, values, revision = 0, action, seen) =>
    call('PUT', `${urlOf(entry)}/draft`, {
      revision,
      seen: seen ?? (await open(entry)).seen,
      values,
      action
    })
  const publish = (entry, revision, more) =>
    call('POST', `${urlOf(entry)}/publish`, { revision, ...more })

  test('has no routes while the setting is off', async () => {
    await server.stop({ timeout: 0 })
    await start({ enabled: false })
    expect((await get('/pack/entries')).statusCode).toBe(404)
    expect((await get('/content/editing')).statusCode).toBe(404)
  })

  test('is for editors, and the switch and the copy for admins', async () => {
    for (const role of [roles.reader, roles.author, roles.admin]) {
      expect((await get('/pack/entries', as(role))).statusCode).toBe(403)
    }
    expect((await get('/content/copy')).statusCode).toBe(403)
    expect((await call('POST', '/content/editing')).statusCode).toBe(403)
  })

  test('finds entries by their words', async () => {
    const entry = await first('persona')
    const { result } = await get(
      `/pack/entries?q=${encodeURIComponent(entry.title)}`
    )
    expect(
      result.flatMap(({ entries }) => entries).map(({ key }) => key)
    ).toContain(entry.key)
    expect((await get('/pack/entries?q=zzzzzz')).result).toEqual([])
  })

  test('publishes nothing until editing is switched on, once, and then closes imports', async () => {
    const entry = await first('capability')
    await save(entry, { name: 'A made-up new name' })
    expect((await publish(entry, 1)).statusCode).toBe(409)

    expect((await switchOn()).result).toMatchObject({ on: true })
    expect((await switchOn()).statusCode).toBe(409)
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'editing-switched-on' })
    )
    await expect(
      createImport(db, { locker, logger, id: 'an-import', startedBy: 'x' })
    ).rejects.toThrow('can no longer be imported')
    expect((await publish(entry, 1)).statusCode).toBe(204)
  })

  describe('once editing is switched on', () => {
    beforeEach(switchOn)

    test('a correction is saved, checked, previewed and published, and can be undone', async () => {
      const entry = await first('area')
      const before = await activeItem('area', entry.key)
      const opened = await open(entry)
      expect(opened).toMatchObject({ revision: 0, draft: null })

      const saved = await save(entry, { name: 'A made-up new area name' })
      expect(saved.result).toMatchObject({
        revision: 1,
        draft: { by: 'Test Editor' }
      })
      expect(await activeItem('area', entry.key)).toEqual(before)

      const checked = (await get(`${urlOf(entry)}/draft/check`)).result
      expect(checked.problems).toEqual([])
      expect(checked.changes).toEqual([
        {
          label: 'Name',
          before: before.data.name,
          after: 'A made-up new area name'
        }
      ])

      const view = await get(
        `${urlOf(entry)}/draft/view?path=${before.path}&kind=area`
      )
      expect(view.result.preview).toBe(true)
      expect(JSON.stringify(view.result)).toContain('A made-up new area name')
      const plain = await get(`/content/view?path=${before.path}&kind=area`)
      const { preview: _, entry: __, ...rest } = view.result
      expect(
        JSON.parse(
          JSON.stringify(rest).replaceAll(
            'A made-up new area name',
            before.data.name
          )
        )
      ).toEqual(JSON.parse(JSON.stringify(plain.result)))

      expect((await publish(entry, 1)).statusCode).toBe(204)
      expect((await activeItem('area', entry.key)).data).toEqual({
        ...before.data,
        name: 'A made-up new area name'
      })
      const versions = (await get('/content/versions', as(roles.admin))).result
      expect(JSON.stringify(versions)).toContain(`area/${entry.key}`)
      expect(audit).toHaveBeenCalledWith(
        expect.objectContaining({ event: 'pack-entry-published' })
      )

      const history = (await get(`${urlOf(entry)}/history`)).result
      expect(history).toEqual([
        expect.objectContaining({ action: 'changed', by: 'Test Editor' })
      ])
      const restored = await call(
        'POST',
        `${urlOf(entry)}/history/${history[0].id}/restore`,
        { state: 'before' }
      )
      expect(restored.statusCode).toBe(200)
      expect((await publish(entry, 1)).statusCode).toBe(204)
      expect((await activeItem('area', entry.key)).data).toEqual(before.data)
      expect((await get(`${urlOf(entry)}/history`)).result[0].action).toBe(
        'restored'
      )
    })

    test('refuses a change over another editor’s, keeping theirs', async () => {
      const entry = await first('capability')
      await save(entry, { name: 'One' })
      const { statusCode, result } = await save(entry, { name: 'Two' })
      expect(statusCode).toBe(409)
      expect(result.stale).toBe(true)
      expect((await open(entry)).fields[0].value).toBe('One')
    })

    test('refuses a page opened before someone else published, though there is no draft', async () => {
      const entry = await first('capability')
      const { seen } = await open(entry)
      await save(entry, { name: 'Published since' })
      await publish(entry, 1)

      const { statusCode } = await save(
        entry,
        { name: 'Old words' },
        0,
        undefined,
        seen
      )
      expect(statusCode).toBe(409)
      expect((await open(entry)).draft).toBeNull()
    })

    test('keeps nothing when nothing was changed', async () => {
      const entry = await first('capability')
      const { fields } = await open(entry)
      const { result } = await save(entry, { name: fields[0].value })
      expect(result.draft).toBeNull()
      expect(await db.collection('packDrafts').countDocuments()).toBe(0)
    })

    test('a blank that is needed is saved, and stops the publish', async () => {
      const entry = await first('capability')
      expect((await save(entry, { name: '' })).statusCode).toBe(200)
      const { statusCode, result } = await publish(entry, 1)
      expect(statusCode).toBe(400)
      expect(result.problems).toEqual([
        { field: 'name', message: 'Enter name' }
      ])
    })

    test('a new name is used wherever the old one was, each with its history', async () => {
      const entry = (await get('/pack/entries?kind=tag')).result[0].entries[0]
      const { usedBy } = await open(entry)
      expect(usedBy.length).toBeGreaterThan(0)
      await save(entry, { name: 'A made-up new tag' })
      expect((await publish(entry, 1)).statusCode).toBe(204)

      const used = await activeItem(usedBy[0].kind, usedBy[0].key)
      expect(JSON.stringify(used)).toContain('A made-up new tag')
      expect((await get(`${urlOf(usedBy[0])}/history`)).result[0].action).toBe(
        'renamed-with'
      )
    })

    test('an entry is added, moved and removed, but not while it is used', async () => {
      const added = await call('POST', '/pack/entries', {
        kind: 'capability',
        name: 'A made-up capability'
      })
      expect(added.statusCode).toBe(201)
      const entry = added.result
      expect(entry.key).toBe('a-made-up-capability')
      expect((await publish(entry, 1)).statusCode).toBe(204)

      const list = async () =>
        (await get('/pack/entries?kind=capability')).result[0].entries.map(
          ({ key }) => key
        )
      const was = await list()
      expect(was.at(-1)).toBe(entry.key)
      expect(
        (await call('POST', `${urlOf(entry)}/move`, { direction: 'up' }))
          .statusCode
      ).toBe(204)
      expect((await list()).at(-2)).toBe(entry.key)

      expect((await call('POST', `${urlOf(entry)}/remove`)).statusCode).toBe(
        204
      )
      expect(await list()).not.toContain(entry.key)
      expect((await get(`${urlOf(entry)}/history`)).result[0].action).toBe(
        'removed'
      )

      const used = { kind: 'capability', key: was[0] }
      const refused = await call('POST', `${urlOf(used)}/remove`)
      expect(refused.statusCode).toBe(409)
      expect(refused.result.usedBy.length).toBeGreaterThan(0)
    })

    test('a draft is kept or discarded when its entry was published under it', async () => {
      const entry = await first('capability')
      await save(entry, { name: 'One' })
      await db
        .collection('packDrafts')
        .updateOne({}, { $set: { base: { name: 'What it was before' } } })

      expect((await publish(entry, 1)).statusCode).toBe(409)
      const kept = await call('POST', `${urlOf(entry)}/draft/keep`, {
        revision: 1
      })
      expect(kept.result.draft.changedSince).toBe(false)
      expect((await publish(entry, 2)).statusCode).toBe(204)
      await save(entry, { name: 'Three' })
      const url = `${urlOf(entry)}/draft?revision=1`
      expect((await call('DELETE', url)).statusCode).toBe(204)
      expect((await open(entry)).draft).toBeNull()
    })

    describe('files', () => {
      const id = '00000000-0000-4000-8000-0000000000aa'
      let entry
      let field

      const fieldsIn = (fields) =>
        fields.flatMap((each) => [
          each,
          ...fieldsIn(each.fields ?? []),
          ...(each.items ?? []).flatMap((item) => fieldsIn(item.fields))
        ])

      beforeEach(async () => {
        const { result } = await get('/pack/entries')
        for (const each of result.flatMap(({ entries }) => entries)) {
          field = fieldsIn((await open(each)).fields).find(
            ({ type, accepts }) => type === 'media' && accepts.includes('png')
          )
          entry = each
          if (field) break
        }
        uploader.initiate.mockResolvedValue({
          uploadId: id,
          uploadUrl: '/upload-and-scan/x'
        })
      })

      const upload = async (filename, contents) => {
        stored.set('imports/x/y', contents)
        uploader.getStatus.mockResolvedValue({
          uploadStatus: 'ready',
          file: { fileStatus: 'complete', filename, s3Key: 'imports/x/y' }
        })
        const started = await call('POST', '/pack/uploads', {
          kind: entry.kind,
          key: entry.key,
          target: { path: field.path }
        })
        expect(started.statusCode).toBe(201)
        return get(`/pack/uploads/${id}`)
      }

      test('puts a clean image in the draft, publishes it, and keeps the old one', async () => {
        const { result } = await upload('A photo.png', png)
        expect(result).toMatchObject({ status: 'done' })
        expect(stored.has('imports/x/y')).toBe(false)

        const opened = await open(entry)
        const now = fieldsIn(opened.fields).find(
          ({ path }) => path === field.path
        ).value
        expect(now).toMatch(/^media\/uploads\/.+\.png$/)
        expect((await get(`/pack/files/${now}`)).rawPayload).toEqual(png)

        expect((await publish(entry, 1)).statusCode).toBe(204)
        expect((await get(`/content/media/${now}`)).statusCode).toBe(200)

        const change = await db.collection('packChanges').findOne()
        const oldKey = change.media.find(
          ({ path }) => path === field.value
        )?.key
        await removeOldContentVersions(db, { mediaStore, logger, keep: 0 })
        if (oldKey) expect(stored.has(oldKey)).toBe(true)
      })

      test.each([
        ['words.png', Buffer.from('only words'), /does not hold that type/],
        ['a.exe', png, /must be one of/],
        ['empty.png', Buffer.alloc(0), /empty/]
      ])('refuses %s', async (name, contents, message) => {
        const { result } = await upload(name, contents)
        expect(result).toMatchObject({
          status: 'failed',
          message: expect.stringMatching(message)
        })
        expect((await open(entry)).draft).toBeNull()
      })

      test('shows an upload only to the editor who started it', async () => {
        await upload('A photo.png', png)
        expect(
          (await get(`/pack/uploads/${id}`, as(roles.editor, otherOid)))
            .statusCode
        ).toBe(404)
      })
    })

    test('a card’s other parts are changed in its change, and published by its approval', async () => {
      const card = await db
        .collection('playcards')
        .findOne({ 'keptParts.0': { $exists: true } })
      const url = `/playcards/${card._id}`
      expect(
        (
          await call('PUT', `${url}/parts`, {
            revision: card.revision,
            values: {}
          })
        ).statusCode
      ).toBe(409)

      const changed = (
        await call('POST', `${url}/changes`, { revision: card.revision })
      ).result
      const parts = (await get(`${url}/parts`)).result
      const texts = []
      const walk = (fields) =>
        fields.forEach((each) => {
          if (each.type === 'text' || each.type === 'prose') texts.push(each)
          walk(each.fields ?? [])
          each.items?.forEach((item) => walk(item.fields))
        })
      walk(parts.fields)
      expect(texts.length).toBeGreaterThan(0)

      const saved = await call('PUT', `${url}/parts`, {
        revision: changed.revision,
        values: { [texts[0].path]: 'Made-up new words' }
      })
      expect(saved.result).toMatchObject({ problems: [] })
      expect(JSON.stringify((await get(`${url}/view`)).result)).toContain(
        'Made-up new words'
      )
      const sent = await call('POST', `${url}/send`, {
        revision: saved.result.revision
      })
      const approved = await call('POST', `${url}/approve`, {
        revision: sent.result.revision
      })
      expect(approved.statusCode).toBe(200)
      expect(
        JSON.stringify(
          await activeItem('experiment', card.path.split('/').pop())
        )
      ).toContain('Made-up new words')
    })

    test('an admin downloads a copy that is a whole content package', async () => {
      const answer = await get('/content/copy', as(roles.admin))
      expect(answer.headers['content-type']).toContain('application/zip')
      const folder = await mkdtemp(join(tmpdir(), 'pack-copy-'))
      try {
        const file = join(folder, 'copy.zip')
        await pipeline(
          Readable.from([answer.rawPayload]),
          createWriteStream(file)
        )
        const source = await openZipPackage(file)
        const checked = await checkPackage(source)
        source.close()
        expect(checked.errors).toEqual([])
        const active = await db
          .collection('contentState')
          .findOne({ _id: 'active' })
        expect(checked.items).toHaveLength(
          await db
            .collection('contentItems')
            .countDocuments({ versionId: active.versionId })
        )
      } finally {
        await rm(folder, { recursive: true })
      }
    })
  })
})
