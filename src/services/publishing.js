import { randomUUID } from 'node:crypto'

import { config } from '#/config.js'
import { composeCards } from '#/content/compose-cards.js'
import { checkVersionItems, mediaPathsIn } from '#/content/package.js'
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
 *    `then` is given what was `before` and the version's `items` and `media`;
 * 5. completes the version, makes it active, and removes old versions as after an import.
 *
 * An entry of the rest of the pack is published the same way (spec 006 research R4): `itemsAs`
 * answers the active version's items with it changed, before the cards are composed in;
 * `checkWith` answers any problems more than an import's checks find; `filesFor` finds the files
 * the active version does not have yet; and `entry` names it on the version.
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
    entry,
    itemsAs = (items) => items,
    checkWith = () => [],
    filesFor = async () => [],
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

    const before = activeItems.map(asPackageItem)
    const fromItems = itemsAs(before)
    const cards = cardsAs(stored, fromItems)
    const { items, hiddenPaths } = composeCards(fromItems, cards)
    const held = new Set(activeMedia.map(({ path }) => path))
    const media = [
      ...activeMedia,
      ...(await filesFor(
        [...new Set(items.flatMap(({ data }) => mediaPathsIn(data)))].filter(
          (path) => !held.has(path)
        )
      ))
    ]
    const checked = checkVersionItems(
      items,
      new Set(media.map(({ path }) => path)),
      { hiddenPaths }
    )
    const problems = [
      ...checked.errors,
      ...checkWith({ before, items, cards, hiddenPaths })
    ]
    if (problems.length > 0) {
      throw new PublishRefused(
        'The pack would not pass its checks with this change',
        400,
        { problems }
      )
    }

    versionId = randomUUID()
    await createContentVersion(db, {
      id: versionId,
      source: 'publish',
      now,
      publishedBy: oid,
      cardId,
      entry,
      // The content is the active version's, with the cards changed
      contentDate: active.contentDate
    })
    await insertMediaFiles(db, versionId, media)
    await insertContentItems(db, versionId, items)

    await then(versionId, { before, items, media })

    await completeContentVersion(db, versionId, {
      counts: { ...countKinds(items), media: media.length }
    })
    await activateContentVersion(db, versionId, { switchedBy: oid, now })
    logger.info(
      `Content version ${versionId} published for ${entry ?? `card ${cardId}`}`
    )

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
