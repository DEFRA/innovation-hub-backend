import Hapi from '@hapi/hapi'
import { audit } from '@defra/cdp-auditing'
import { MongoClient } from 'mongodb'

import { organisations } from './organisations.js'
import { failAction } from '#/common/helpers/fail-action.js'
import {
  addOrganisation,
  createOrganisationIndexes,
  updateOrganisation
} from '#/services/organisations.js'
import { roles, userToken } from '#/plugins/user-token.js'
import {
  audience,
  issuer,
  makeToken,
  startJwksServer,
  userTokenHeader
} from '#/common/test-helpers/user-tokens.js'

vi.mock('@defra/cdp-auditing', () => ({ audit: vi.fn() }))

const as = (...personRoles) =>
  userTokenHeader(makeToken({ roles: personRoles }))
const tokenOid = '00000000-0000-4000-8000-000000000001'

describe('organisation routes', () => {
  let client
  let db
  let jwksServer
  let server

  beforeAll(async () => {
    client = await MongoClient.connect(globalThis.__MONGO_URI__)
    db = client.db('organisation-route-test')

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
    server.route(organisations)
    await server.initialize()
  })

  beforeEach(async () => {
    audit.mockClear()
    await db.dropDatabase()
    await createOrganisationIndexes(db)
    await db
      .collection('people')
      .insertOne({ _id: tokenOid, name: 'Test Reader' })
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
    await jwksServer.stop({ timeout: 0 })
    await client.close()
  })

  test.each([
    ['an author', roles.author],
    ['an editor', roles.editor],
    ['an admin', roles.admin]
  ])('%s sees the organisations not retired', async (_who, role) => {
    await addOrganisation(db, { name: 'Made-up Ltd' })
    const old = await addOrganisation(db, { name: 'Old Ltd' })
    await updateOrganisation(db, old.id, { retired: true })

    const response = await server.inject({
      url: '/organisations',
      headers: as(role)
    })

    expect(response.statusCode).toBe(200)
    expect(response.result.map(({ name }) => name)).toEqual(['Made-up Ltd'])
  })

  test('only an admin sees the retired ones too', async () => {
    const old = await addOrganisation(db, { name: 'Old Ltd' })
    await updateOrganisation(db, old.id, { retired: true })
    const list = (role) =>
      server.inject({ url: '/organisations?retired=true', headers: as(role) })

    expect((await list(roles.admin)).result).toHaveLength(1)
    expect((await list(roles.author)).result).toHaveLength(0)
  })

  test('a reader cannot see them', async () => {
    const response = await server.inject({
      url: '/organisations',
      headers: as(roles.reader)
    })

    expect(response.statusCode).toBe(403)
  })

  describe('keeping the list', () => {
    test('an admin adds, renames and retires one, each audited', async () => {
      const added = await server.inject({
        method: 'POST',
        url: '/organisations',
        headers: as(roles.admin),
        payload: { name: 'Made-up Ltd' }
      })
      expect(added.statusCode).toBe(201)

      const renamed = await server.inject({
        method: 'PUT',
        url: `/organisations/${added.result.id}`,
        headers: as(roles.admin),
        payload: { name: 'Made-up Limited', retired: true }
      })

      expect(renamed.result).toEqual({
        id: added.result.id,
        name: 'Made-up Limited',
        retired: true
      })
      expect(audit.mock.calls.map(([event]) => event.event)).toEqual([
        'organisation-added',
        'organisation-changed'
      ])
      expect(audit).toHaveBeenLastCalledWith({
        event: 'organisation-changed',
        service: 'backend',
        oid: tokenOid,
        organisationId: added.result.id,
        retired: true
      })
    })

    test.each([roles.author, roles.editor])(
      '%s cannot change it',
      async (role) => {
        const response = await server.inject({
          method: 'POST',
          url: '/organisations',
          headers: as(role),
          payload: { name: 'Made-up Ltd' }
        })

        expect(response.statusCode).toBe(403)
      }
    )

    test.each([
      [
        'a name taken',
        'made-up ltd',
        409,
        'There is already an organisation called made-up ltd'
      ],
      ['no name', '  ', 400, 'Enter the organisation’s name'],
      [
        'a name too long',
        'x'.repeat(101),
        400,
        'The organisation’s name must be 100 characters or fewer'
      ]
    ])('refuses %s, saying why', async (_what, name, statusCode, message) => {
      await addOrganisation(db, { name: 'Made-up Ltd' })

      const response = await server.inject({
        method: 'POST',
        url: '/organisations',
        headers: as(roles.admin),
        payload: { name }
      })

      expect(response.statusCode).toBe(statusCode)
      expect(response.result.message).toBe(message)
    })

    test('answers 404 for an organisation there is not', async () => {
      const response = await server.inject({
        method: 'PUT',
        url: '/organisations/00000000-0000-4000-8000-0000000000ff',
        headers: as(roles.admin),
        payload: { retired: true }
      })

      expect(response.statusCode).toBe(404)
    })
  })

  describe('a person’s organisation', () => {
    const mine = (role) =>
      server.inject({ url: '/people/me/organisation', headers: as(role) })
    const choose = (role, organisationId) =>
      server.inject({
        method: 'PUT',
        url: '/people/me/organisation',
        headers: as(role),
        payload: { organisationId }
      })

    test('an author has none until they choose one, once', async () => {
      const made = await addOrganisation(db, { name: 'Made-up Ltd' })
      const other = await addOrganisation(db, { name: 'Other Ltd' })

      expect((await mine(roles.author)).result).toEqual({ organisation: null })
      expect((await choose(roles.author, made.id)).statusCode).toBe(200)
      expect((await mine(roles.author)).result).toEqual({ organisation: made })
      expect(audit).toHaveBeenCalledWith({
        event: 'person-organisation-set',
        service: 'backend',
        oid: tokenOid,
        organisationId: made.id
      })

      const again = await choose(roles.author, other.id)
      expect(again.statusCode).toBe(409)
      expect(again.result.message).toBe(
        'Your organisation is already set. Ask an admin to change it'
      )
    })

    test('an admin changes it, and an author cannot change another’s', async () => {
      const made = await addOrganisation(db, { name: 'Made-up Ltd' })
      const change = (role) =>
        server.inject({
          method: 'PUT',
          url: `/people/${tokenOid}/organisation`,
          headers: as(role),
          payload: { organisationId: made.id }
        })

      expect((await change(roles.author)).statusCode).toBe(403)
      expect((await change(roles.admin)).statusCode).toBe(200)
      expect((await mine(roles.author)).result).toEqual({ organisation: made })
    })
  })
})
