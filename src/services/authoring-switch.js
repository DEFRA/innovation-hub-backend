import { randomUUID } from 'node:crypto'
import { audit } from '@defra/cdp-auditing'

import { fieldsFromItem } from '#/content/card-fields.js'
import {
  contentLock,
  findActiveContentVersion
} from '#/services/content-versions.js'
import { record } from '#/services/playcards.js'

/**
 * The one-way switch that makes the service the place cards are kept (research R4). Switching on
 * carries every experiment of the active version into the store as a published card, with its
 * prose turned back into the form's Markdown and the rest kept as it was, so composing the cards
 * gives back the same version. From then on publishing is allowed, and imports compose the
 * service's cards over a package.
 */
const state = (db) => db.collection('contentState')
const cards = (db) => db.collection('playcards')
const people = (db) => db.collection('people')

const authoringStateId = 'authoring'

/** A switch the rules refuse, with the HTTP status that says why. */
export class AuthoringRefused extends Error {
  constructor(message, statusCode) {
    super(message)
    this.statusCode = statusCode
  }
}

/** Whether card writing is switched on: `{ on, since, by }`, `by` with the admin's name. */
export async function authoringState(db) {
  const found = await state(db).findOne({ _id: authoringStateId })
  if (!found) {
    return { on: false }
  }
  const person = await people(db).findOne(
    { _id: found.by },
    { projection: { name: 1 } }
  )
  return {
    on: true,
    since: found.since,
    by: { oid: found.by, name: person?.name ?? null }
  }
}

/** True once card writing is switched on. */
export async function isAuthoringOn(db) {
  return Boolean(await state(db).findOne({ _id: authoringStateId }))
}

/**
 * Where an experiment item sits in its area, as a placement: in a themes area, its entry's group
 * and place there; elsewhere its order.
 */
export function placementOf(item, area, lanes = []) {
  const placement = {
    area: item.data.area,
    role: item.data.role,
    // The pack's other views that name it (research R12), as they are
    people: lanes
      .filter((lane) => lane.data.ideas.includes(item.data.id))
      .map((lane) => lane.key),
    connected: (item.data.connectedIdeas?.inPack ?? [])
      .map(({ idea }) => idea)
      .filter((idea) => idea !== undefined)
  }
  if (area?.data.template === 'themes') {
    for (const [group, { entries }] of area.data.groups.entries()) {
      const position = entries.findIndex(({ idea }) => idea === item.data.id)
      if (position !== -1) return { ...placement, group, position }
    }
    return placement
  }
  return {
    ...placement,
    ...(item.order !== undefined && { position: item.order })
  }
}

/** An experiment item as a published card with no author: only editors change it. */
export function carriedInCard(item, area, now, lanes = []) {
  const { fields, kept, keptParts } = fieldsFromItem(item.data)
  return {
    _id: randomUUID(),
    status: 'published',
    hidden: false,
    number: item.data.id,
    path: item.path,
    placement: placementOf(item, area, lanes),
    illustration: item.data.example.illustration,
    fields,
    kept,
    keptParts,
    revision: 1,
    createdAt: now,
    updatedAt: now,
    publishedAt: now
  }
}

/**
 * Switches card writing on, once, under the `content-import` lock so no import changes the active
 * version part way. Each card is written only if no card has its number yet, so a switch that
 * stopped part way finishes cleanly when tried again; the switch is recorded last. Answers the
 * state. Refused: 409 if it is already on, an import is running or no version is active.
 */
export async function switchAuthoringOn(
  db,
  { locker, logger, oid, now = new Date() }
) {
  const lock = await locker.lock(contentLock)
  if (!lock) {
    throw new AuthoringRefused(
      'An import or a publish is running. Try again in a minute',
      409
    )
  }

  let carried = 0
  try {
    if (await isAuthoringOn(db)) {
      throw new AuthoringRefused('Card writing is already switched on', 409)
    }
    const active = await findActiveContentVersion(db)
    if (!active) {
      throw new AuthoringRefused('No content version is active', 409)
    }

    const items = await db
      .collection('contentItems')
      .find({
        versionId: active.id,
        kind: { $in: ['experiment', 'area', 'inspirationLane'] }
      })
      .toArray()
    const areas = new Map(
      items.filter(({ kind }) => kind === 'area').map((a) => [a.key, a])
    )
    const lanes = items.filter(({ kind }) => kind === 'inspirationLane')

    for (const item of items.filter(({ kind }) => kind === 'experiment')) {
      const card = carriedInCard(item, areas.get(item.data.area), now, lanes)
      const { upsertedCount } = await cards(db).updateOne(
        { number: card.number },
        { $setOnInsert: card },
        { upsert: true }
      )
      if (upsertedCount > 0) {
        carried += 1
        await record(db, card, 'carried-in', { oid }, { now, logger })
      }
    }

    await state(db).insertOne({ _id: authoringStateId, since: now, by: oid })
  } finally {
    await lock.free()
  }

  logger.info(`Card writing switched on, carrying in ${carried} cards`)
  audit({
    event: 'authoring-switched-on',
    service: 'backend',
    oid,
    cards: carried
  })
  return authoringState(db)
}
