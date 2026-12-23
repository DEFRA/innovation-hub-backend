import { MongoClient } from 'mongodb'

import {
  OrganisationRefused,
  addOrganisation,
  createOrganisationIndexes,
  listOrganisations,
  personOrganisation,
  setPersonOrganisation,
  updateOrganisation
} from './organisations.js'

describe('#organisations', () => {
  let client
  let db
  const oid = '00000000-0000-4000-8000-000000000004'

  beforeAll(async () => {
    client = await MongoClient.connect(globalThis.__MONGO_URI__)
    db = client.db('organisations-test')
  })

  beforeEach(async () => {
    await db.dropDatabase()
    await createOrganisationIndexes(db)
    await db.collection('people').insertOne({ _id: oid, name: 'Test Author' })
  })

  afterAll(async () => {
    await client.close()
  })

  const refusal = async (work) => {
    try {
      await work()
    } catch (error) {
      expect(error).toBeInstanceOf(OrganisationRefused)
      return { message: error.message, statusCode: error.statusCode }
    }
    throw new Error('Expected a refusal')
  }

  test('lists organisations by name, leaving out retired ones unless asked', async () => {
    const zed = await addOrganisation(db, { name: ' Zed Made-up Ltd ' })
    await addOrganisation(db, { name: 'acme made-up' })
    await addOrganisation(db, { name: 'Defra' })
    await updateOrganisation(db, zed.id, { retired: true })

    expect((await listOrganisations(db)).map(({ name }) => name)).toEqual([
      'acme made-up',
      'Defra'
    ])
    expect(
      (await listOrganisations(db, { includeRetired: true })).map(
        ({ name, retired }) => [name, retired]
      )
    ).toEqual([
      ['acme made-up', false],
      ['Defra', false],
      ['Zed Made-up Ltd', true]
    ])
  })

  test('refuses a name already taken, whatever its case', async () => {
    const first = await addOrganisation(db, { name: 'Made-up Ltd' })
    const second = await addOrganisation(db, { name: 'Other Ltd' })

    expect(
      await refusal(() => addOrganisation(db, { name: 'made-up LTD' }))
    ).toEqual({
      message: 'There is already an organisation called made-up LTD',
      statusCode: 409
    })
    expect(
      await refusal(() =>
        updateOrganisation(db, second.id, { name: 'MADE-UP LTD' })
      )
    ).toMatchObject({ statusCode: 409 })
    expect(
      await updateOrganisation(db, first.id, { name: 'Made-Up Ltd' })
    ).toMatchObject({
      name: 'Made-Up Ltd'
    })
  })

  test('answers null when renaming an organisation there is not', async () => {
    expect(
      await updateOrganisation(db, '00000000-0000-4000-8000-0000000000ff', {
        name: 'Made-up'
      })
    ).toBeNull()
  })

  test('a person chooses their organisation once', async () => {
    const chosen = await addOrganisation(db, { name: 'Made-up Ltd' })
    const other = await addOrganisation(db, { name: 'Other Ltd' })

    expect(await personOrganisation(db, oid)).toBeNull()
    await setPersonOrganisation(db, oid, chosen.id)
    expect(await personOrganisation(db, oid)).toEqual(chosen)

    expect(
      await refusal(() => setPersonOrganisation(db, oid, other.id))
    ).toEqual({
      message: 'Your organisation is already set. Ask an admin to change it',
      statusCode: 409
    })
  })

  test('an admin changes a person’s organisation, even to a retired one', async () => {
    const chosen = await addOrganisation(db, { name: 'Made-up Ltd' })
    const retired = await addOrganisation(db, { name: 'Old Ltd' })
    await updateOrganisation(db, retired.id, { retired: true })
    await setPersonOrganisation(db, oid, chosen.id)

    await setPersonOrganisation(db, oid, retired.id, { byAdmin: true })

    expect(await personOrganisation(db, oid)).toMatchObject({ name: 'Old Ltd' })
  })

  test.each([
    ['a retired organisation', true],
    ['one that does not exist', false]
  ])('a person cannot choose %s', async (_what, exists) => {
    const retired = await addOrganisation(db, { name: 'Old Ltd' })
    await updateOrganisation(db, retired.id, { retired: true })
    const id = exists ? retired.id : '00000000-0000-4000-8000-0000000000ff'

    expect(await refusal(() => setPersonOrganisation(db, oid, id))).toEqual({
      message: 'Choose an organisation from the list',
      statusCode: 400
    })
  })

  test('refuses someone who has never signed in', async () => {
    const chosen = await addOrganisation(db, { name: 'Made-up Ltd' })

    expect(
      await refusal(() =>
        setPersonOrganisation(db, 'never-signed-in', chosen.id)
      )
    ).toMatchObject({ statusCode: 404 })
  })
})
