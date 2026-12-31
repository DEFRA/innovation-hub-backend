/**
 * People who have signed in to the frontend or the admin service. The services report each
 * sign-in, so the Hub keeps its own record of who has used it, and an admin can find a person
 * by email. Roles are not stored: they come from the person's token on each request.
 */
const collection = (db) => db.collection('people')

export const signInServices = ['frontend', 'admin']

export async function createPeopleIndexes(db) {
  await collection(db).createIndex({ email: 1 })
}

export async function recordSignIn(
  db,
  { oid, name, email, service, now = new Date() }
) {
  if (!signInServices.includes(service)) {
    throw new Error(`Unknown sign-in service: ${service}`)
  }

  await collection(db).updateOne(
    { _id: oid },
    {
      $set: {
        name,
        email: email?.toLowerCase() ?? null,
        lastSignInAt: now,
        lastService: service
      },
      $setOnInsert: { firstSignInAt: now }
    },
    { upsert: true }
  )
}

/**
 * Finds the people who signed in with this email, ignoring case: emails are stored lower case.
 * Returns the fields an admin needs to pick a person, and the organisation they write for once
 * it is set (contracts/backend-api.yaml `Person`).
 */
export async function findPeopleByEmail(db, email) {
  const found = await collection(db)
    .find({ email: email.toLowerCase() })
    .sort({ lastSignInAt: -1 })
    .toArray()

  return found.map(
    ({ _id, name, email: storedEmail, lastSignInAt, organisationId }) => ({
      oid: _id,
      name,
      email: storedEmail,
      lastSignInAt,
      ...(organisationId && { organisationId })
    })
  )
}
