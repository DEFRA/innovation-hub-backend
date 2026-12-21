/**
 * Revocations of people's sessions (research R6). The frontend and the admin service keep
 * separate session stores, so the backend holds one record per person, and each service ends
 * any session of that person's that started before `revokedAt`.
 */
const collection = (db) => db.collection('sessionRevocations')

/**
 * Records that `revokedBy` ended the sessions of the person `oid`, replacing any earlier
 * revocation. Returns false, and records nothing, if no one with that object ID has signed in.
 */
export async function revokeSessions(db, { oid, revokedBy, now = new Date() }) {
  const person = await db
    .collection('people')
    .findOne({ _id: oid }, { projection: { _id: 1 } })

  if (!person) {
    return false
  }

  await collection(db).updateOne(
    { _id: oid },
    { $set: { revokedAt: now, revokedBy } },
    { upsert: true }
  )

  return true
}

/**
 * The person's latest revocation, or null if their sessions were never ended.
 */
export async function getRevocation(db, oid) {
  const revocation = await collection(db).findOne({ _id: oid })

  return revocation ? { revokedAt: revocation.revokedAt } : null
}
