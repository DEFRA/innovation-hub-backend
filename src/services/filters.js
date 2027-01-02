import { filterNames, noValue } from '#/content/idea-search.js'
import { isAuthoringOn } from '#/services/authoring-switch.js'
import { findActiveContentVersion } from '#/services/content-versions.js'

/**
 * The lists behind the filters of "Find an idea" (spec 005 research R4): delivery groups, themes,
 * missions and statuses. Admins keep them. Cards and shared addresses hold a value's key, made
 * from its first name and never changed, so renaming it breaks neither. A retired value is no
 * longer offered, and cards keep it.
 */
const values = (db) => db.collection('filterValues')
const cards = (db) => db.collection('playcards')
const state = (db) => db.collection('contentState')

// "Made-up group" and "made-up group" are one value
const caseIgnored = { locale: 'en', strength: 2 }
const duplicateKey = 11000
const startedStateId = 'filters'

export const nameLimit = 100
// The most values of one filter a card may have, or an address may choose
export const mostValues = 50
export const keyPattern = /^[a-z0-9-]{1,64}$/

/** A change the rules refuse, with the HTTP status that says why, and a message in plain words. */
export class FilterRefused extends Error {
  constructor(message, statusCode) {
    super(message)
    this.statusCode = statusCode
  }
}

export async function createFilterIndexes(db) {
  await values(db).createIndex(
    { filter: 1, name: 1 },
    { unique: true, collation: caseIgnored, name: 'name_unique_case_ignored' }
  )
  await values(db).createIndex({ filter: 1, order: 1 })
}

const shown = ({ key, name, retired }) => ({ key, name, retired })
const idOf = (filter, key) => `${filter}/${key}`

const inOrder = (db, filter) =>
  values(db).find({ filter }).sort({ order: 1, key: 1 }).toArray()

/** The values in use of every filter, in order: `{ group: [{ key, name }], … }`. */
export async function valuesInUse(db) {
  const found = await values(db)
    .find({ retired: false })
    .sort({ order: 1, key: 1 })
    .toArray()
  return Object.fromEntries(
    filterNames.map((filter) => [
      filter,
      found
        .filter((value) => value.filter === filter)
        .map(({ key, name }) => ({ key, name }))
    ])
  )
}

/** Every list, in order, retired values too, each with how many published cards have it. */
export async function listFilters(db) {
  const [found, published] = await Promise.all([
    values(db).find().sort({ order: 1, key: 1 }).toArray(),
    cards(db)
      .find({ status: 'published' }, { projection: { values: 1 } })
      .toArray()
  ])
  return filterNames.map((filter) => ({
    filter,
    values: found
      .filter((value) => value.filter === filter)
      .map((value) => ({
        ...shown(value),
        cards: published.filter((card) =>
          card.values?.[filter]?.includes(value.key)
        ).length
      }))
  }))
}

/** A key in words from a value's name, with a number added should another value have it. */
function keyFor(name, taken) {
  const words =
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\p{M}'’]/gu, '')
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 56)
      .replace(/^-+|-+$/g, '') || 'value'
  let key = words
  for (let suffix = 2; taken.has(key) || key === noValue; suffix += 1) {
    key = `${words}-${suffix}`
  }
  return key
}

/** Adds a value, last in its list. */
export async function addValue(db, filter, { name, now = new Date() }) {
  const existing = await inOrder(db, filter)
  const trimmed = name.trim()
  const key = keyFor(trimmed, new Set(existing.map((value) => value.key)))
  const value = {
    _id: idOf(filter, key),
    filter,
    key,
    name: trimmed,
    order: (existing.at(-1)?.order ?? -1) + 1,
    retired: false,
    createdAt: now,
    updatedAt: now
  }
  try {
    await values(db).insertOne(value)
  } catch (error) {
    throw nameTaken(error, trimmed)
  }
  return shown(value)
}

/** Renames or retires a value, or brings it back. Returns null if there is none. */
export async function updateValue(
  db,
  filter,
  key,
  { name, retired, now = new Date() }
) {
  const changes = {
    ...(name !== undefined && { name: name.trim() }),
    ...(retired !== undefined && { retired }),
    updatedAt: now
  }
  try {
    const updated = await values(db).findOneAndUpdate(
      { _id: idOf(filter, key) },
      { $set: changes },
      { returnDocument: 'after' }
    )
    return updated ? shown(updated) : null
  } catch (error) {
    throw nameTaken(error, changes.name)
  }
}

/** Moves a value one place up or down its list. Returns null if there is none. */
export async function moveValue(db, filter, key, direction) {
  const list = await inOrder(db, filter)
  const from = list.findIndex((value) => value.key === key)
  if (from === -1) return null

  const value = list[from]
  const to = from + (direction === 'up' ? -1 : 1)
  if (to >= 0 && to < list.length) {
    list.splice(from, 1)
    list.splice(to, 0, value)
    await values(db).bulkWrite(
      list.map(({ _id }, order) => ({
        updateOne: { filter: { _id }, update: { $set: { order } } }
      }))
    )
  }
  return shown(value)
}

function nameTaken(error, name) {
  return error?.code === duplicateKey
    ? new FilterRefused(`The list already has ${name}`, 409)
    : error
}

/** What is wrong with a card's new values: each must be in use, or one the card already has. */
export async function valueProblems(db, chosen, before = {}) {
  const inUse = await valuesInUse(db)
  return filterNames
    .filter((filter) =>
      chosen[filter].some(
        (key) =>
          !inUse[filter].some((value) => value.key === key) &&
          !before[filter]?.includes(key)
      )
    )
    .map((filter) => ({ field: filter, message: 'Choose from the list' }))
}

// --- Starting from the pack (research R5) ----------------------------------------------------

const startingStatuses = {
  new: 'New',
  assessed: 'Assessed',
  setAside: 'Set aside'
}

/** The key of the value with this name, added to the list if it is not there. */
async function ensureValue(db, filter, name, now) {
  const find = () =>
    values(db).findOne({ filter, name }, { collation: caseIgnored })
  const existing = await find()
  return existing
    ? existing.key
    : (await addValue(db, filter, { name, now })).key
}

/**
 * Fills the lists from the pack, and gives each published card its starting values, once: when the
 * feature is on, card writing is switched on and a version is active. Runs at start-up and when
 * card writing is switched on. A card that has values is never touched, and the work is recorded
 * as done last, so a run that stopped part way finishes when tried again.
 */
export async function startFilters(db, { locker, logger, now = new Date() }) {
  const ready = async () =>
    !(await state(db).findOne({ _id: startedStateId })) &&
    (await isAuthoringOn(db))
  if (!(await ready())) return

  const lock = await locker.lock('start-filters')
  if (!lock) {
    logger.info('Another instance is starting the filter lists')
    return
  }

  try {
    const active = await findActiveContentVersion(db)
    if (!active || !(await ready())) return

    const items = await db
      .collection('contentItems')
      .find({
        versionId: active.id,
        kind: {
          $in: [
            'theme',
            'transformationMission',
            'originalExperiment',
            'assessment',
            'setAside'
          ]
        }
      })
      .sort({ order: 1, key: 1 })
      .toArray()
    const startingValues = await fillLists(db, items, now)

    const published = await cards(db)
      .find({ status: 'published', values: { $exists: false } })
      .project({ number: 1 })
      .toArray()
    for (const { _id, number } of published) {
      await cards(db).updateOne(
        { _id, values: { $exists: false } },
        { $set: { values: startingValues(number) } }
      )
    }

    await state(db).insertOne({ _id: startedStateId, startedAt: now })
    logger.info(
      `The filter lists are started, with values for ${published.length} cards`
    )
  } finally {
    await lock.free()
  }
}

/** Adds the pack's themes, missions and the statuses; answers a card's values by its number. */
async function fillLists(db, items, now) {
  const ofKind = (kind) => items.filter((item) => item.kind === kind)

  const themes = []
  for (const { data } of ofKind('theme')) {
    const key = await ensureValue(db, 'theme', data.title, now)
    themes.push({ key, ideas: data.ideas })
  }
  const missions = new Map()
  for (const { data } of ofKind('transformationMission')) {
    missions.set(data.code, await ensureValue(db, 'mission', data.name, now))
  }
  const status = {}
  for (const [each, name] of Object.entries(startingStatuses)) {
    status[each] = await ensureValue(db, 'status', name, now)
  }

  const strategies = new Map(
    ofKind('originalExperiment').map(({ data }) => [data.id, data.strategy])
  )
  // An assessment's and a set-aside reason's key is the idea's number
  const has = (kind, number) =>
    ofKind(kind).some(({ key }) => key === String(number))

  return (number) => {
    const strategy = strategies.get(number)
    return {
      group: [],
      theme: themes
        .filter(({ ideas }) => ideas.includes(number))
        .map(({ key }) => key),
      mission: [strategy?.primaryMission, strategy?.secondaryMission]
        .map((code) => missions.get(code))
        .filter(Boolean),
      status: [
        has('setAside', number)
          ? status.setAside
          : has('assessment', number)
            ? status.assessed
            : status.new
      ]
    }
  }
}
