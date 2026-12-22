import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'

import { checkPackage, openFolderPackage } from '#/content/package.js'
import { loadVersion, versionDetails } from '#/services/content-imports.js'
import {
  activateContentVersion,
  createContentVersion,
  failContentVersion,
  findActiveContentVersion
} from '#/services/content-versions.js'

/** The made-up content package, laid out as a folder. Nothing in it is real content. */
export const fixturePackageFolder = fileURLToPath(
  new URL('../fixtures/content', import.meta.url)
)

/** The empty fixture version an earlier release seeded, which this one removes. */
export const earlierFixtureVersionId = 'fixture-1'

/**
 * Seeds the made-up content package when no version is active, so the services have something to
 * read before real content is imported. It goes through the same checks and load as an import,
 * and its media go to the media bucket. Safe to run on every start: once a version is active it
 * does nothing.
 *
 * A lock stops two instances seeding at once; the one that does not get it leaves the work to
 * the other. A failure is logged and leaves the store as it was, so the service still starts.
 */
export async function seedFixtures({
  db,
  locker,
  logger,
  mediaStore,
  folder = fixturePackageFolder
}) {
  const lock = await locker.lock('seed-fixtures')

  if (!lock) {
    logger.info('Another instance is seeding fixtures')
    return
  }

  let versionId
  try {
    await removeEarlierFixture(db, logger)

    if (await findActiveContentVersion(db)) {
      return
    }

    const source = await openFolderPackage(folder)
    const checked = await checkPackage(source)
    if (checked.errorCount > 0) {
      throw new Error(
        `The fixture package has ${checked.errorCount} problems, the first: ${checked.errors[0].code} at ${checked.errors[0].where}`
      )
    }

    versionId = randomUUID()
    await createContentVersion(db, {
      id: versionId,
      source: 'fixture',
      ...versionDetails(checked.manifest)
    })
    await loadVersion(db, { mediaStore, source, checked, versionId })
    await activateContentVersion(db, versionId, { switchedBy: 'seed' })
    logger.info(`Fixture content version ${versionId} is active`)
  } catch (error) {
    if (versionId) {
      await failContentVersion(db, versionId).catch(() => {})
    }
    logger.error(`The fixture content was not seeded: ${error.message}`)
  } finally {
    await lock.free()
  }
}

/** Removes the earlier release's empty fixture version, and its place as the active version. */
async function removeEarlierFixture(db, logger) {
  const { deletedCount } = await db
    .collection('contentVersions')
    .deleteOne({ _id: earlierFixtureVersionId })

  if (deletedCount === 0) {
    return
  }

  await db
    .collection('contentState')
    .deleteOne({ _id: 'active', versionId: earlierFixtureVersionId })
  await db
    .collection('contentItems')
    .deleteMany({ versionId: earlierFixtureVersionId })
  await db
    .collection('mediaFiles')
    .deleteMany({ versionId: earlierFixtureVersionId })
  logger.info(`Removed the earlier fixture version ${earlierFixtureVersionId}`)
}
