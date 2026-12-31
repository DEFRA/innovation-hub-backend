import Hapi from '@hapi/hapi'
import { MongoClient } from 'mongodb'

import { playcards } from './playcards.js'
import { failAction } from '#/common/helpers/fail-action.js'
import {
  addOrganisation,
  createOrganisationIndexes,
  setPersonOrganisation
} from '#/services/organisations.js'
import { createPlaycardIndexes } from '#/services/playcards.js'
import { roles, userToken } from '#/plugins/user-token.js'
import {
  audience,
  issuer,
  makeToken,
  startJwksServer,
  userTokenHeader
} from '#/common/test-helpers/user-tokens.js'

vi.mock('@defra/cdp-auditing', () => ({ audit: vi.fn() }))

const tokenOid = '00000000-0000-4000-8000-000000000001'
const as = (...personRoles) =>
  userTokenHeader(makeToken({ roles: personRoles }))
const asAnother = (role) =>
  userTokenHeader(
    makeToken({ oid: '00000000-0000-4000-8000-000000000002', roles: [role] })
  )

describe('playcard routes', () => {
  let client
  let db
  let jwksServer
  let server

  beforeAll(async () => {
    client = await MongoClient.connect(globalThis.__MONGO_URI__)
    db = client.db('playcard-route-test')

    const jwks = await startJwksServer()
    jwksServer = jwks.server

    // The service token is checked by the server's default strategy, tested in
    // service-auth.test.js; here the routes run without it.
    server = Hapi.server({
      routes: { validate: { options: { abortEarly: false }, failAction } }
    })
    await server.register({
      plugin: userToken.plugin,
      options: { issuer, audience, jwksUri: jwks.jwksUri }
    })
    server.decorate('request', 'db', () => db, { apply: true })
    server.route(playcards)
    await server.initialize()
  })

  beforeEach(async () => {
    await db.dropDatabase()
    await createOrganisationIndexes(db)
    await createPlaycardIndexes(db)
    await db
      .collection('people')
      .insertOne({ _id: tokenOid, name: 'Test Author' })
    const organisation = await addOrganisation(db, { name: 'Made-up Ltd' })
    await setPersonOrganisation(db, tokenOid, organisation.id)
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
    await jwksServer.stop({ timeout: 0 })
    await client.close()
  })

  const start = async (headers = as(roles.author)) =>
    server.inject({ method: 'POST', url: '/playcards', headers })

  test('an author starts a card, and lists and reads it', async () => {
    const started = await start()
    expect(started.statusCode).toBe(201)
    const { id } = started.result

    const list = await server.inject({
      url: '/playcards',
      headers: as(roles.author)
    })
    const card = await server.inject({
      url: `/playcards/${id}`,
      headers: as(roles.author)
    })

    expect(list.result).toEqual([
      expect.objectContaining({
        id,
        status: 'draft',
        authorName: 'Test Author'
      })
    ])
    expect(card.result).toMatchObject({ id, revision: 1, fields: {} })
  })

  test.each([
    ['GET', '/playcards'],
    ['POST', '/playcards'],
    ['GET', '/playcards/00000000-0000-4000-8000-0000000000c1'],
    ['PUT', '/playcards/00000000-0000-4000-8000-0000000000c1/fields'],
    ['POST', '/playcards/00000000-0000-4000-8000-0000000000c1/send'],
    ['POST', '/playcards/00000000-0000-4000-8000-0000000000c1/changes'],
    ['DELETE', '/playcards/00000000-0000-4000-8000-0000000000c1?revision=1'],
    [
      'DELETE',
      '/playcards/00000000-0000-4000-8000-0000000000c1/change?revision=1'
    ],
    ['GET', '/playcards/00000000-0000-4000-8000-0000000000c1/events'],
    ['GET', '/playcards/00000000-0000-4000-8000-0000000000c1/view']
  ])('%s %s refuses a reader', async (method, url) => {
    const response = await server.inject({
      method,
      url,
      headers: as(roles.reader),
      payload: url.endsWith('/fields')
        ? { revision: 1, fields: {} }
        : method === 'POST' && /\/(send|changes)$/.test(url)
          ? { revision: 1 }
          : undefined
    })

    expect(response.statusCode).toBe(403)
  })

  const id = '00000000-0000-4000-8000-0000000000c1'
  test.each([
    ['GET', '/playcards/illustrations', undefined],
    ['GET', '/playcards/areas', undefined],
    ['GET', '/playcards/views', undefined],
    ['GET', `/playcards/illustrations/${'a'.repeat(64)}.svg`, undefined],
    ['POST', `/playcards/${id}/return`, { revision: 1, comments: 'Made up' }],
    [
      'PUT',
      `/playcards/${id}/placement`,
      {
        revision: 1,
        area: 'made-up-area',
        illustration: 'media/images/made-up.svg'
      }
    ],
    ['POST', `/playcards/${id}/approve`, { revision: 1 }]
  ])('%s %s is for editors only', async (method, url, payload) => {
    for (const role of [roles.reader, roles.author, roles.admin]) {
      const response = await server.inject({
        method,
        url,
        headers: as(role),
        payload
      })

      expect(response.statusCode).toBe(403)
    }
  })

  test.each(['hide', 'show'])(
    'POST /playcards/{id}/%s is for editors and admins',
    async (action) => {
      for (const [role, statusCode] of [
        [roles.reader, 403],
        [roles.author, 403],
        [roles.editor, 404],
        [roles.admin, 404]
      ]) {
        const response = await server.inject({
          method: 'POST',
          url: `/playcards/${id}/${action}`,
          headers: as(role),
          payload: { revision: 1 }
        })

        expect(response.statusCode).toBe(statusCode)
      }
    }
  )

  test('a return needs comments', async () => {
    const response = await server.inject({
      method: 'POST',
      url: `/playcards/${id}/return`,
      headers: as(roles.editor),
      payload: { revision: 1, comments: '  ' }
    })

    expect(response.statusCode).toBe(400)
  })

  test('an admin reads a card’s history, but cannot start one', async () => {
    const { id } = (await start()).result

    expect((await start(as(roles.admin))).statusCode).toBe(403)
    const events = await server.inject({
      url: `/playcards/${id}/events`,
      headers: as(roles.admin)
    })
    expect(events.result).toEqual([
      expect.objectContaining({ action: 'started', who: 'Test Author' })
    ])
  })

  test('saving answers each field’s problem', async () => {
    const { id } = (await start()).result

    const response = await server.inject({
      method: 'PUT',
      url: `/playcards/${id}/fields`,
      headers: as(roles.author),
      payload: { revision: 1, fields: { title: 'x'.repeat(200) } }
    })

    expect(response.statusCode).toBe(400)
    expect(response.result).toMatchObject({
      message: 'There is a problem with the card',
      problems: [{ field: 'title', message: expect.any(String) }]
    })
  })

  test('a write from an older copy answers 409, marked stale', async () => {
    const { id } = (await start()).result
    const save = () =>
      server.inject({
        method: 'PUT',
        url: `/playcards/${id}/fields`,
        headers: as(roles.author),
        payload: { revision: 1, fields: { title: 'Made-up' } }
      })
    expect((await save()).statusCode).toBe(200)

    const again = await save()

    expect(again.statusCode).toBe(409)
    expect(again.result).toMatchObject({ stale: true })
  })

  test('sending answers what is missing', async () => {
    const { id } = (await start()).result

    const response = await server.inject({
      method: 'POST',
      url: `/playcards/${id}/send`,
      headers: as(roles.author),
      payload: { revision: 1 }
    })

    expect(response.statusCode).toBe(400)
    expect(response.result.problems).toContainEqual({
      field: 'title',
      message: expect.any(String)
    })
  })

  test('another author gets 404, and the author deletes their draft', async () => {
    const { id } = (await start()).result

    const theirs = await server.inject({
      url: `/playcards/${id}`,
      headers: asAnother(roles.author)
    })
    const deleted = await server.inject({
      method: 'DELETE',
      url: `/playcards/${id}?revision=1`,
      headers: as(roles.author)
    })

    expect(theirs.statusCode).toBe(404)
    expect(deleted.statusCode).toBe(204)
  })

  test('the preview answers 404 while no version is active', async () => {
    const { id } = (await start()).result

    const response = await server.inject({
      url: `/playcards/${id}/view?item=page/layout&kind=experiment`,
      headers: as(roles.author)
    })

    expect(response.statusCode).toBe(404)
    expect(response.result.message).toBe('No content version is active')
  })

  test.each([
    ['an ID that is not one', 'GET', '/playcards/not-an-id', undefined],
    [
      'no revision',
      'POST',
      '/playcards/00000000-0000-4000-8000-0000000000c1/send',
      {}
    ],
    ['an unknown status', 'GET', '/playcards?status=lost', undefined]
  ])('refuses %s with 400', async (_what, method, url, payload) => {
    const response = await server.inject({
      method,
      url,
      headers: as(roles.editor),
      payload
    })

    expect(response.statusCode).toBe(400)
  })
})
