import {
  activateContentVersion,
  completeContentVersion,
  createContentVersion,
  findActiveContentVersion
} from '#/services/content-versions.js'

export const fixtureContentVersionId = 'fixture-1'

/**
 * Seeds the made-up fixture content version, so the platform has something to read end to end
 * before real content exists. Safe to run on every start: it only adds what is missing, and it
 * never replaces a version that is already active.
 *
 * A lock stops two instances seeding at once; the one that does not get it leaves the work to
 * the other.
 */
export async function seedFixtures({ db, locker, logger }) {
  const lock = await locker.lock('seed-fixtures')

  if (!lock) {
    logger.info('Another instance is seeding fixtures')
    return
  }

  try {
    const existing = await db
      .collection('contentVersions')
      .findOne({ _id: fixtureContentVersionId })

    if (!existing) {
      await createContentVersion(db, {
        id: fixtureContentVersionId,
        source: 'fixture'
      })
    }

    if (existing?.status !== 'complete') {
      await completeContentVersion(db, fixtureContentVersionId)
    }

    if (!(await findActiveContentVersion(db))) {
      await activateContentVersion(db, fixtureContentVersionId, {
        switchedBy: 'seed'
      })
      logger.info(
        `Fixture content version ${fixtureContentVersionId} is active`
      )
    }
  } finally {
    await lock.free()
  }
}
