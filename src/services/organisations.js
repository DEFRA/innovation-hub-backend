import { randomUUID } from 'node:crypto'

/**
 * The organisations card authors work for: Defra and its suppliers (research R14). Admins keep the
 * list; an author chooses theirs once, before their first card, and it is copied to each card they
 * start. A retired organisation is not offered to new authors, and cards keep it.
 */
const organisations = (db) => db.collection('organisations')
const people = (db) => db.collection('people')

// Names are unique whatever their case: "Made-up Ltd" and "made-up ltd" are one organisation
const caseIgnored = { locale: 'en', strength: 2 }

export const nameLimit = 100

/** A change the rules refuse, with the HTTP status that says why, and a message in plain words. */
export class OrganisationRefused extends Error {
  constructor(message, statusCode) {
    super(message)
    this.statusCode = statusCode
  }
}

export async function createOrganisationIndexes(db) {
  await organisations(db).createIndex(
    { name: 1 },
    { unique: true, collation: caseIgnored, name: 'name_unique_case_ignored' }
  )
}

const shown = ({ _id, name, retired }) => ({ id: _id, name, retired })

/** The organisations, by name; retired ones only if asked for. */
export async function listOrganisations(db, { includeRetired = false } = {}) {
  const found = await organisations(db)
    .find(includeRetired ? {} : { retired: false })
    .collation(caseIgnored)
    .sort({ name: 1 })
    .toArray()
  return found.map(shown)
}

export async function findOrganisation(db, id) {
  const found = await organisations(db).findOne({ _id: id })
  return found ? shown(found) : null
}

export async function addOrganisation(db, { name, now = new Date() }) {
  const organisation = {
    _id: randomUUID(),
    name: name.trim(),
    retired: false,
    createdAt: now,
    updatedAt: now
  }
  try {
    await organisations(db).insertOne(organisation)
  } catch (error) {
    throw nameTaken(error, organisation.name)
  }
  return shown(organisation)
}

/** Renames or retires an organisation, or brings it back. Returns null if there is none. */
export async function updateOrganisation(
  db,
  id,
  { name, retired, now = new Date() }
) {
  const changes = {
    ...(name !== undefined && { name: name.trim() }),
    ...(retired !== undefined && { retired }),
    updatedAt: now
  }
  try {
    const updated = await organisations(db).findOneAndUpdate(
      { _id: id },
      { $set: changes },
      { returnDocument: 'after' }
    )
    return updated ? shown(updated) : null
  } catch (error) {
    throw nameTaken(error, changes.name)
  }
}

function nameTaken(error, name) {
  return error?.code === 11000
    ? new OrganisationRefused(
        `There is already an organisation called ${name}`,
        409
      )
    : error
}

/** The person's organisation, or null if they have not chosen one. */
export async function personOrganisation(db, oid) {
  const person = await people(db).findOne(
    { _id: oid },
    { projection: { organisationId: 1 } }
  )
  return person?.organisationId
    ? findOrganisation(db, person.organisationId)
    : null
}

/**
 * Sets a person's organisation. A person chooses theirs once, from those not retired; after that
 * only an admin changes it (`byAdmin`), to any organisation. The person must have signed in.
 */
export async function setPersonOrganisation(
  db,
  oid,
  organisationId,
  { byAdmin = false } = {}
) {
  const organisation = await findOrganisation(db, organisationId)
  if (!organisation || (organisation.retired && !byAdmin)) {
    throw new OrganisationRefused('Choose an organisation from the list', 400)
  }

  const result = await people(db).updateOne(
    byAdmin ? { _id: oid } : { _id: oid, organisationId: { $exists: false } },
    { $set: { organisationId } }
  )

  if (result.matchedCount === 0) {
    const person = await people(db).findOne({ _id: oid })
    throw person
      ? new OrganisationRefused(
          'Your organisation is already set. Ask an admin to change it',
          409
        )
      : new OrganisationRefused('No one with that ID has signed in', 404)
  }
  return organisation
}
