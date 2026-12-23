import { randomUUID } from 'node:crypto'

import { config } from '#/config.js'
import { composeCards } from '#/content/compose-cards.js'
import { checkVersionItems } from '#/content/package.js'
import {
  activateContentVersion,
  completeContentVersion,
  contentLock,
  createContentVersion,
  failContentVersion,
  findActiveContentVersion,
  removeOldContentVersions
} from '#/services/content-versions.js'
import {
  insertContentItems,
  insertMediaFiles
} from '#/services/content-items.js'

/**
 * Publishing (research R2): a new content version built from the active one, with the service's
 * cards composed into it (R3), checked as an import's items are, and made active. Readers see it
 * on their next page, and an admin undoes it by switching back to the version before.
 */

/** A publish the rules refuse, with the HTTP status that says why and any problems found. */
export class PublishRefused extends Error {
  constructor(message, statusCode, { problems } = {}) {
    super(message)
    this.statusCode = statusCode
    this.problems = problems
  }
}

const playcards = (db) => db.collection('playcards')

/** A version's items in the shape an import gives them, without what the store adds. */
const asPackageItem = ({ kind, key, path, order, data }) => ({
  kind,
  key,
  ...(path !== undefined && { path }),
  ...(order !== undefined && { order }),
  data
})

/**
 * Publishes the service's cards. Under the `content-import` lock, so no import, switch or other
 * publish sees it half done:
 *
 * 1. reads the cards that have been published, and gives them, with the active version's items,
 *    to `cardsAs`, which answers them as they are to be, such as with the card being approved
 *    published (it may throw to refuse);
 * 2. composes them into the active version's items and checks the result;
 * 3. builds the new version (source `publish`), sharing the active one's media files;
 * 4. calls `then(versionId)`, which writes what the publish is for, such as the card's new
 *    status: if it throws, the version, still being built, is failed and nothing changes for
 *    readers;
 * 5. completes the version, makes it active, and removes old versions as after an import.
 *
 * Answers the new version's ID. Refused with `PublishRefused`: 409 while an import or another
 * publish runs or no version is active, 400 with the problems if the checks fail.
 */
export async function publishCards(
  db,
  {
    locker,
    logger,
    mediaStore,
    oid,
    cardId,
    cardsAs = (cards) => cards,
    then = async () => {},
    now = new Date()
  }
) {
  const lock = await locker.lock(contentLock)
  if (!lock) {
    throw new PublishRefused(
      'An import or another publish is running. Try again in a minute',
      409
    )
  }

  let versionId
  try {
    const active = await findActiveContentVersion(db)
    if (!active) {
      throw new PublishRefused('No content version is active', 409)
    }

    const [activeItems, activeMedia, stored] = await Promise.all([
      db.collection('contentItems').find({ versionId: active.id }).toArray(),
      db.collection('mediaFiles').find({ versionId: active.id }).toArray(),
      playcards(db)
        .find({ number: { $exists: true } })
        .toArray()
    ])

    const fromItems = activeItems.map(asPackageItem)
    const { items, hiddenPaths } = composeCards(
      fromItems,
      cardsAs(stored, fromItems)
    )
    const checked = checkVersionItems(
      items,
      new Set(activeMedia.map(({ path }) => path)),
      { hiddenPaths }
    )
    if (checked.errorCount > 0) {
      throw new PublishRefused(
        'The pack would not pass its checks with this change',
        400,
        { problems: checked.errors }
      )
    }

    versionId = randomUUID()
    await createContentVersion(db, {
      id: versionId,
      source: 'publish',
      now,
      publishedBy: oid,
      cardId,
      // The content is the active version's, with the cards changed
      contentDate: active.contentDate
    })
    await insertMediaFiles(db, versionId, activeMedia)
    await insertContentItems(db, versionId, items)

    await then(versionId)

    await completeContentVersion(db, versionId, {
      counts: { ...countKinds(items), media: activeMedia.length }
    })
    await activateContentVersion(db, versionId, { switchedBy: oid, now })
    logger.info(`Content version ${versionId} published for card ${cardId}`)

    // The new version is active whatever happens here: what is left is removed after the next
    await removeOldContentVersions(db, {
      mediaStore,
      logger,
      keep: config.get('contentVersionsKept')
    }).catch((error) => {
      logger.warn(`Older versions could not be removed (${error.name})`)
    })
  } catch (error) {
    if (versionId) {
      await failContentVersion(db, versionId).catch(() => {})
    }
    throw error
  } finally {
    await lock.free()
  }

  return versionId
}

function countKinds(items) {
  const counts = {}
  for (const { kind } of items) counts[kind] = (counts[kind] ?? 0) + 1
  return counts
}
