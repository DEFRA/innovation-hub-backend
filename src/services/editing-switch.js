import { audit } from '@defra/cdp-auditing'

import { isAuthoringOn } from '#/services/authoring-switch.js'
import {
  contentLock,
  findActiveContentVersion
} from '#/services/content-versions.js'

/**
 * The one-way switch that makes the service the only place the pack is kept (spec 006 research
 * R8). It changes no content. From then on entries can be published, and no package can be
 * imported over them.
 */
const state = (db) => db.collection('contentState')
const editingStateId = 'editing'

/** A switch the rules refuse: a 409 with why. */
export class EditingRefused extends Error {}

export async function isEditingOn(db) {
  return Boolean(await state(db).findOne({ _id: editingStateId }))
}

/** Whether editing is switched on: `{ on, since, by }`, `by` with the admin's name. */
export async function editingState(db) {
  const [found, authoring] = await Promise.all([
    state(db).findOne({ _id: editingStateId }),
    isAuthoringOn(db)
  ])
  if (!found) return { on: false, authoring }
  const person = await db
    .collection('people')
    .findOne({ _id: found.by }, { projection: { name: 1 } })
  return {
    on: true,
    authoring,
    since: found.since,
    by: { oid: found.by, name: person?.name ?? null }
  }
}

/** Switches editing on, once, under the lock, so no import is part way. */
export async function switchEditingOn(
  db,
  { locker, logger, oid, now = new Date() }
) {
  const lock = await locker.lock(contentLock)
  if (!lock) {
    throw new EditingRefused(
      'An import or a publish is running. Try again in a minute'
    )
  }
  try {
    if (await isEditingOn(db)) {
      throw new EditingRefused('Editing is already switched on')
    }
    if (!(await isAuthoringOn(db))) {
      throw new EditingRefused(
        'Switch on card writing first: until then the cards come from the package'
      )
    }
    if (!(await findActiveContentVersion(db))) {
      throw new EditingRefused('No content version is active')
    }
    await state(db).insertOne({ _id: editingStateId, since: now, by: oid })
  } finally {
    await lock.free()
  }

  logger.info('Editing the pack switched on: imports are closed')
  audit({ event: 'editing-switched-on', service: 'backend', oid })
  return editingState(db)
}
