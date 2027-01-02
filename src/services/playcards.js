import { randomUUID } from 'node:crypto'
import { audit } from '@defra/cdp-auditing'

import {
  cardFields,
  checkFields,
  fieldsFor,
  formFor,
  isNeeded,
  keptPartPaths,
  keptPartsOf,
  missingFields,
  newCardKept,
  previewData,
  setAt
} from '#/content/card-fields.js'
import {
  acceptsAt,
  applyFile,
  formFields as entryFields,
  fromForm,
  toForm
} from '#/content/entry-form.js'
import { mediaPathsIn } from '#/content/package.js'
import { placementProblem, placesIn } from '#/content/compose-cards.js'
import { isAuthoringOn } from '#/services/authoring-switch.js'
import { readActiveView } from '#/services/content-items.js'
import { findActiveContentVersion } from '#/services/content-versions.js'
import {
  activePack,
  allowed,
  changedForm,
  filesFor,
  optionsFor
} from '#/services/pack-entries.js'
import { valueProblems, valuesInUse } from '#/services/filters.js'
import { PublishRefused, publishCards } from '#/services/publishing.js'
import { personOrganisation } from '#/services/organisations.js'
import { roles } from '#/plugins/user-token.js'

/**
 * Playcards as people write them, apart from content versions (research R1): drafts never reach
 * readers, who read only the active version. A card holds the form's fields, the parts of its
 * experiment item the form does not edit (`kept`), its status and a revision that rises with every
 * write, so a write made from an older copy is refused rather than overwriting someone's work (R9).
 * Each step is recorded in the card's history and sent as an audit event.
 *
 * A published card's change is held in `change`, so readers keep the published card until the
 * change is approved. Saving and sending work on the change when there is one.
 */
const cards = (db) => db.collection('playcards')
const events = (db) => db.collection('playcardEvents')
const people = (db) => db.collection('people')
const organisations = (db) => db.collection('organisations')

export const statuses = ['draft', 'submitted', 'returned', 'published']
const editable = ['draft', 'returned']

// "saved" is recorded at most once per person per card in this time, to keep the history readable
const savedRecordedEvery = 60 * 60 * 1000

/**
 * A step the rules refuse, with the HTTP status that says why and a message in plain words.
 * `problems` lists each field's problem; `stale` marks a write made from an older copy.
 */
export class PlaycardRefused extends Error {
  constructor(message, statusCode, { problems, stale } = {}) {
    super(message)
    this.statusCode = statusCode
    this.problems = problems
    this.stale = stale
  }
}

const noSuchCard = () => new PlaycardRefused('There is no such card', 404)

export async function createPlaycardIndexes(db) {
  await cards(db).createIndex({ authorOid: 1, updatedAt: -1 })
  await cards(db).createIndex({ status: 1, submittedAt: 1 })
  await cards(db).createIndex({ 'change.status': 1 })
  await cards(db).createIndex({ number: 1 }, { unique: true, sparse: true })
  await cards(db).createIndex({ path: 1 }, { unique: true, sparse: true })
  await events(db).createIndex({ cardId: 1, at: -1 })
}

const isEditor = (user) => user.roles.includes(roles.editor)

/** The fields being written, and their status: the change's, if a published card has one. */
function draftOf(card) {
  return card.change
    ? { status: card.change.status, fields: card.change.fields, at: 'change.' }
    : { status: card.status, fields: card.fields, at: '' }
}

/**
 * What the card will keep: its parts as an editor's change leaves them, if it changes them (spec
 * 006), with what is wrong with them.
 */
function keptOf(card) {
  const form = card.change?.parts
  if (!form) return { kept: card.kept, problems: [] }
  const { data, problems } = fromForm('experiment', form, {
    only: keptPartPaths(card.kept)
  })
  return { kept: data, problems }
}

/**
 * The card, if this person may work on it: an editor any card, an author only their own. Another
 * author's card answers as if there were none, so its existence is not given away.
 */
async function findCard(db, user, id) {
  const card = await cards(db).findOne({ _id: id })
  if (!card || (!isEditor(user) && card.authorOid !== user.oid)) {
    throw noSuchCard()
  }
  return card
}

/**
 * Only a draft or a returned card, or change, can be written; an editor may also correct one sent
 * for review, before approving it (FR-018).
 */
function mustBeEditable(card, user) {
  const { status } = draftOf(card)
  if (
    editable.includes(status) ||
    (status === 'submitted' && user && isEditor(user))
  ) {
    return
  }
  throw new PlaycardRefused(
    status === 'submitted'
      ? 'This card has been sent for review, so it cannot be changed until an editor returns it'
      : 'This card is published. Start a change to edit it',
    409
  )
}

function mustBeCurrent(card, revision) {
  if (card.revision !== revision) {
    throw stale()
  }
}

const stale = () =>
  new PlaycardRefused(
    'Someone else changed this card after you opened it. Open it again to see their changes',
    409,
    { stale: true }
  )

const asProblems = (problems) =>
  problems.map(({ path, text }) => ({ field: path, message: text }))

/** The names of the cards' authors and organisations, by ID. */
async function namesFor(db, found) {
  const authorOids = [...new Set(found.map((card) => card.authorOid))]
  const organisationIds = [...new Set(found.map((card) => card.organisationId))]
  const [authors, orgs] = await Promise.all([
    people(db)
      .find({ _id: { $in: authorOids } }, { projection: { name: 1 } })
      .toArray(),
    organisations(db)
      .find({ _id: { $in: organisationIds } }, { projection: { name: 1 } })
      .toArray()
  ])
  return {
    author: new Map(authors.map(({ _id, name }) => [_id, name])),
    organisation: new Map(orgs.map(({ _id, name }) => [_id, name]))
  }
}

function summary(card, names) {
  return {
    id: card._id,
    title: draftOf(card).fields.title || card.fields.title || null,
    status: card.status,
    change: card.change ? { status: card.change.status } : null,
    hidden: card.hidden ?? false,
    authorName: names.author.get(card.authorOid) ?? null,
    organisation: names.organisation.get(card.organisationId) ?? null,
    submittedAt: card.submittedAt ?? null,
    updatedAt: card.updatedAt,
    number: card.number ?? null,
    path: card.path ?? null
  }
}

function view(card, names) {
  const { fields } = draftOf(card)
  const offered = fieldsFor(card.kept)
  return {
    ...summary(card, names),
    change: card.change
      ? { status: card.change.status, startedAt: card.change.startedAt }
      : null,
    fields,
    sections: formFor(card.kept),
    offered: offered.map(({ path }) => path),
    needed: offered
      .filter((field) => isNeeded(field, card.kept))
      .map(({ path }) => path),
    missing: missingFields(fields, card.kept),
    kept: card.keptParts ?? [],
    placement: card.placement ?? null,
    illustration: card.illustration ?? null,
    values: card.values ?? null,
    revision: card.revision,
    createdAt: card.createdAt,
    publishedAt: card.publishedAt ?? null
  }
}

async function answer(db, card, shape = view) {
  return shape(card, await namesFor(db, [card]))
}

/**
 * Lists cards, most recently changed first. An author gets their own. An editor gets every card,
 * or only theirs (`author: 'me'`), or those of one status, a change counting by its own status;
 * sent cards come oldest first, as an editor works through them.
 */
export async function listPlaycards(db, user, { status, author } = {}) {
  const filter = {}
  if (!isEditor(user) || author === 'me') {
    filter.authorOid = user.oid
  }
  let sort = { updatedAt: -1 }
  if (status === 'published') {
    filter.status = 'published'
  } else if (status) {
    filter.$or = [{ status }, { 'change.status': status }]
  }
  if (status === 'submitted') {
    sort = { submittedAt: 1 }
  }

  const found = await cards(db).find(filter).sort(sort).toArray()
  const names = await namesFor(db, found)
  return found.map((card) => summary(card, names))
}

export async function getPlaycard(db, user, id) {
  return answer(db, await findCard(db, user, id))
}

/** Starts a card as a draft, for the plain layout, with the author's organisation. */
export async function startPlaycard(
  db,
  user,
  { now = new Date(), logger } = {}
) {
  const organisation = await personOrganisation(db, user.oid)
  if (!organisation) {
    throw new PlaycardRefused(
      'Choose your organisation before you start a card',
      409
    )
  }

  const card = {
    _id: randomUUID(),
    status: 'draft',
    fields: {},
    kept: newCardKept(),
    keptParts: [],
    authorOid: user.oid,
    organisationId: organisation.id,
    revision: 1,
    createdAt: now,
    updatedAt: now
  }
  await cards(db).insertOne(card)
  await record(db, card, 'started', user, { now, logger })
  return answer(db, card)
}

/**
 * Saves some of the card's fields, given in the shape of the item's data. The fields are checked
 * as a whole, and on a problem nothing is saved.
 */
export async function saveFields(
  db,
  user,
  id,
  { revision, fields },
  { now = new Date(), logger } = {}
) {
  const card = await findCard(db, user, id)
  mustBeEditable(card, user)
  mustBeCurrent(card, revision)

  const draft = draftOf(card)
  const { given, unknown } = formFields(fields)
  if (unknown.length > 0) {
    throw new PlaycardRefused('The card has no such field', 400, {
      problems: unknown.map((path) => ({
        field: path,
        message: 'The card has no such field'
      }))
    })
  }

  const next = structuredClone(draft.fields)
  for (const [path, value] of given) {
    setAt(next, path, value)
  }
  const problems = checkFields(next, card.kept, { previous: draft.fields })
  if (problems.length > 0) {
    throw new PlaycardRefused('There is a problem with the card', 400, {
      problems: asProblems(problems)
    })
  }

  const saved = await write(db, card, {
    $set: { [`${draft.at}fields`]: next, updatedAt: now }
  })
  await record(db, saved, 'saved', user, { now, logger })
  return answer(db, saved)
}

/**
 * The form for the parts of a card its own form keeps as they are (spec 006 research R1): for an
 * editor, in a change of a published card.
 */
export async function getParts(db, user, id) {
  return partsView(
    await findCard(db, user, id),
    await partOptions(db, user, id)
  )
}

async function partOptions(db, user, id) {
  const card = await findCard(db, user, id)
  return {
    ...optionsFor(await activePack(db), 'experiment'),
    only: keptPartPaths(card.kept)
  }
}

const partsForm = (card) =>
  card.change?.parts ?? toForm('experiment', card.kept)

function partsView(card, options) {
  const { title } = draftOf(card).fields
  return {
    id: card._id,
    title,
    kept: card.keptParts ?? [],
    revision: card.revision,
    fields: entryFields('experiment', partsForm(card), options),
    problems: fromForm('experiment', partsForm(card), options).problems
  }
}

async function writeParts(db, user, id, revision, changeTo, { now, logger }) {
  const card = await findCard(db, user, id)
  if (!card.change) {
    throw new PlaycardRefused(
      'Start a change of this card first, then change its other parts',
      409
    )
  }
  mustBeEditable(card, user)
  if (revision !== undefined) mustBeCurrent(card, revision)
  const options = await partOptions(db, user, id)
  const saved = await write(db, card, {
    $set: {
      'change.parts': changeTo(partsForm(card), options),
      updatedAt: now
    }
  })
  await record(db, saved, 'saved', user, { now, logger })
  return partsView(saved, options)
}

/** Saves those parts in the card's change, which goes through its review as it always does. */
export const saveParts = (
  db,
  user,
  id,
  { revision, values, action },
  { now = new Date(), logger } = {}
) =>
  writeParts(
    db,
    user,
    id,
    revision,
    (form, options) =>
      changedForm('experiment', form, { values, action }, options),
    { now, logger }
  )

/** Puts an uploaded file in one of those parts. */
export const putFileInParts = (
  db,
  user,
  id,
  target,
  file,
  { now = new Date(), logger } = {}
) =>
  writeParts(
    db,
    user,
    id,
    undefined,
    (form, options) =>
      allowed(target.path, () =>
        applyFile('experiment', form, target, file, options)
      ),
    { now, logger }
  )

/** What a file for one of those parts may be, as extensions. */
export async function partsAccept(db, user, id, target) {
  const card = await findCard(db, user, id)
  const options = await partOptions(db, user, id)
  return allowed(target.path, () =>
    acceptsAt('experiment', partsForm(card), target, options)
  )
}

/** Splits what was sent into the form's fields, by path, and any path the form does not have. */
function formFields(fields) {
  const paths = cardFields.map(({ path }) => path)
  const given = []
  const unknown = []

  const walk = (object, prefix) => {
    for (const [key, value] of Object.entries(object)) {
      const path = prefix ? `${prefix}.${key}` : key
      if (paths.includes(path)) {
        given.push([path, value])
      } else if (
        value !== null &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        paths.some((known) => known.startsWith(`${path}.`))
      ) {
        walk(value, path)
      } else {
        unknown.push(path)
      }
    }
  }
  walk(fields, '')

  return { given, unknown }
}

/**
 * Starts a change of a published card (FR-024): a copy of its published fields, written and sent
 * for review as a new card is. Readers keep seeing the published card until the change is
 * approved. A card has one change at a time.
 */
export async function startChange(
  db,
  user,
  id,
  { revision },
  { now = new Date(), logger } = {}
) {
  const card = await findCard(db, user, id)
  if (card.status !== 'published') {
    throw new PlaycardRefused(
      'Only a published card can be changed this way. Edit it on its task list',
      409
    )
  }
  if (card.change) {
    throw new PlaycardRefused(
      'A change of this card is already being written. Carry on with that one',
      409
    )
  }
  mustBeCurrent(card, revision)

  const changed = await write(db, card, {
    $set: {
      change: {
        status: 'draft',
        fields: structuredClone(card.fields),
        startedBy: user.oid,
        startedAt: now
      },
      updatedAt: now
    }
  })
  await record(db, changed, 'change-started', user, { now, logger })
  return answer(db, changed)
}

/**
 * Discards a change of a published card that is not with an editor (FR-024). The published card
 * stays as it was, for readers and in the service. Its history is kept.
 */
export async function discardChange(
  db,
  user,
  id,
  { revision },
  { now = new Date(), logger } = {}
) {
  const card = await findCard(db, user, id)
  if (!card.change) {
    throw new PlaycardRefused('This card has no change to discard', 409)
  }
  mustBeEditable(card)
  mustBeCurrent(card, revision)

  const discarded = await write(db, card, {
    $unset: { change: '' },
    $set: { updatedAt: now }
  })
  await record(db, discarded, 'change-discarded', user, { now, logger })
  return answer(db, discarded)
}

/**
 * The fields a card's videos and diagrams are checked against when it is sent or approved: a
 * change may keep those of the published card, and a new card has none, as an editor places
 * them.
 */
const publishedFields = (card) =>
  card.status === 'published' ? card.fields : {}

/** Sends the card, or its change, for review, once every field it needs is filled in. */
export async function sendPlaycard(
  db,
  user,
  id,
  { revision },
  { now = new Date(), logger } = {}
) {
  const card = await findCard(db, user, id)
  mustBeEditable(card)
  mustBeCurrent(card, revision)

  const draft = draftOf(card)
  const problems = [
    ...asProblems(
      checkFields(draft.fields, card.kept, {
        sending: true,
        previous: publishedFields(card)
      })
    ),
    ...keptOf(card).problems
  ]
  if (problems.length > 0) {
    throw new PlaycardRefused(
      'The card cannot be sent until these are put right',
      400,
      { problems }
    )
  }

  const sent = await write(db, card, {
    $set: {
      [`${draft.at}status`]: 'submitted',
      submittedAt: now,
      updatedAt: now
    }
  })
  await record(db, sent, 'sent', user, { now, logger })
  return answer(db, sent)
}

/** Deletes a card never published. Its history is kept. */
export async function deletePlaycard(
  db,
  user,
  id,
  { revision },
  { now = new Date(), logger } = {}
) {
  const card = await findCard(db, user, id)
  if (card.status === 'published') {
    throw new PlaycardRefused(
      'A published card cannot be deleted. An editor can hide it instead',
      409
    )
  }
  mustBeEditable(card)
  mustBeCurrent(card, revision)

  const { deletedCount } = await cards(db).deleteOne({
    _id: card._id,
    revision
  })
  if (deletedCount === 0) {
    throw stale()
  }
  await record(db, card, 'deleted', user, { now, logger })
}

// Review (research R10, R11): an editor returns a sent card with comments, or places it, chooses
// its drawing and approves it, which publishes it.

const cardWritingOff = () =>
  new PlaycardRefused(
    'Card writing is not switched on yet. An admin switches it on from the content page of the admin service',
    409
  )

function mustBeSent(card, doing) {
  if (draftOf(card).status !== 'submitted') {
    throw new PlaycardRefused(
      `Only a card sent for review can be ${doing}`,
      409
    )
  }
}

/** The active version's items, as an import gives them. */
async function activeItems(db) {
  const active = await findActiveContentVersion(db)
  if (!active) {
    throw new PlaycardRefused('No content version is active', 409)
  }
  return db
    .collection('contentItems')
    .find({ versionId: active.id }, { projection: { _id: 0, versionId: 0 } })
    .toArray()
}

/** Returns a sent card, or change, to its author with the editor's comments. */
export async function returnPlaycard(
  db,
  user,
  id,
  { revision, comments },
  { now = new Date(), logger } = {}
) {
  const card = await findCard(db, user, id)
  mustBeSent(card, 'returned')
  mustBeCurrent(card, revision)

  const draft = draftOf(card)
  const returned = await write(db, card, {
    $set: { [`${draft.at}status`]: 'returned', updatedAt: now }
  })
  await record(db, returned, 'returned', user, { now, logger, comments })
  return answer(db, returned)
}

/**
 * The pack's drawings, each used as an illustration by an experiment or an original experiment,
 * with the experiments that use it: path to `[{ number, title }]`.
 */
export function drawingsIn(items) {
  const drawings = new Map()
  const walk = (value, item) => {
    if (Array.isArray(value)) {
      value.forEach((each) => walk(each, item))
    } else if (value && typeof value === 'object') {
      for (const [key, each] of Object.entries(value)) {
        if (key === 'illustration' && typeof each === 'string') {
          const users = drawings.get(each) ?? []
          if (item.kind === 'experiment' && key === 'illustration') {
            const used = { number: item.data.id, title: item.data.title }
            if (!users.some(({ number }) => number === used.number)) {
              users.push(used)
            }
          }
          drawings.set(each, users)
        } else {
          walk(each, item)
        }
      }
    }
  }
  for (const item of items) {
    if (['experiment', 'originalExperiment'].includes(item.kind)) {
      walk(item.data, item)
    }
  }
  return drawings
}

/** The drawings an editor chooses a card's illustration from, each with its address. */
export async function listDrawings(db) {
  const items = await activeItems(db)
  const active = await findActiveContentVersion(db)
  const drawings = drawingsIn(items)
  const files = await db
    .collection('mediaFiles')
    .find({ versionId: active.id, path: { $in: [...drawings.keys()] } })
    .toArray()
  const addressOf = new Map(files.map(({ path, key }) => [path, `/${key}`]))
  return [...drawings]
    .filter(([path]) => addressOf.has(path))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, usedBy]) => ({
      path,
      address: addressOf.get(path),
      usedBy: usedBy.sort((a, b) => a.number - b.number)
    }))
}

/**
 * The media key of one of the pack's drawings, by its file name, for an editor to see it; null if
 * the active version has no such drawing.
 */
export async function findDrawing(db, name) {
  const items = await activeItems(db)
  const active = await findActiveContentVersion(db)
  const file = await db
    .collection('mediaFiles')
    .findOne({ versionId: active.id, key: `media/${name}` })
  return file && drawingsIn(items).has(file.path) ? { key: file.key } : null
}

/** Where each area of the pack takes a new card, in the pack's order of areas. */
export async function listPlaces(db) {
  const items = await activeItems(db)
  return items
    .filter(({ kind }) => kind === 'area')
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .map((area) => placesIn(area, items))
}

/**
 * The pack's other views a card can be added to (research R12), for the editor's place page: the
 * inspiration lanes, each with the people it names, and the ideas a card can connect to, by
 * number and title.
 */
export async function listViews(db) {
  const items = await activeItems(db)
  const named = (kind) =>
    new Map(
      items.filter((item) => item.kind === kind).map((item) => [item.key, item])
    )
  const areas = named('area')
  const people = named('inspirationPerson')
  return {
    people: items
      .filter(({ kind }) => kind === 'inspirationLane')
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      .map((lane) => ({
        key: lane.key,
        name:
          lane.data.title ?? areas.get(lane.data.area)?.data.name ?? lane.key,
        people: lane.data.people
          .map(({ person }) => people.get(person)?.data.name)
          .filter(Boolean)
      })),
    ideas: items
      .filter(({ kind }) => kind === 'experiment')
      .map(({ data }) => ({ number: data.id, title: data.title }))
      .sort((a, b) => a.number - b.number)
  }
}

/** What is wrong with a card's choice of the other views, if anything. */
function viewProblems({ people, connected }, items, card) {
  const lanes = new Set(
    items.filter(({ kind }) => kind === 'inspirationLane').map(({ key }) => key)
  )
  const ideas = new Set(
    items
      .filter(({ kind }) => kind === 'experiment')
      .map(({ data }) => data.id)
      .filter((number) => number !== card.number)
  )
  return [
    ...(people?.some((key) => !lanes.has(key))
      ? [{ field: 'people', message: 'Choose people from the pack’s list' }]
      : []),
    ...(connected?.some((number) => !ideas.has(number))
      ? [
          {
            field: 'connected',
            message: 'Choose connected ideas from the pack’s other cards'
          }
        ]
      : [])
  ]
}

/**
 * Places a sent card, or a published one, and chooses its drawing. The role follows from the
 * area's layout, or stays as it is for a card already there. Placing a published card publishes
 * it at once; a sent card's place is used when it is approved.
 */
export async function placePlaycard(
  db,
  user,
  id,
  { revision, area, group, position, illustration, people, connected },
  { now = new Date(), logger, locker, mediaStore } = {}
) {
  const card = await findCard(db, user, id)
  const published = card.status === 'published'
  // The other views stay as they were unless chosen again
  const views = {
    people: people ?? card.placement?.people,
    connected: connected ?? card.placement?.connected
  }
  if (!published) {
    mustBeSent(card, 'placed')
  }
  mustBeCurrent(card, revision)

  const items = await activeItems(db)
  const areaItem = items.find(
    (item) => item.kind === 'area' && item.key === area
  )
  const already = items.find(
    (item) =>
      item.kind === 'experiment' &&
      item.data.id === card.number &&
      item.data.area === area
  )
  const role = already
    ? already.data.role
    : areaItem && placesIn(areaItem, items).role
  const placement = {
    area,
    ...(role && { role }),
    ...(group !== undefined && { group }),
    ...(position !== undefined && { position }),
    ...(views.people && { people: views.people }),
    ...(views.connected && { connected: views.connected })
  }

  const problems = viewProblems({ people, connected }, items, card)
  const where = placementProblem(placement, items, card)
  if (where) {
    problems.push({ field: 'area', message: where })
  }
  if (!drawingsIn(items).has(illustration)) {
    problems.push({
      field: 'illustration',
      message: 'Choose one of the pack’s drawings'
    })
  }
  if (problems.length > 0) {
    throw new PlaycardRefused('The card cannot be placed there', 400, {
      problems
    })
  }

  const update = { $set: { placement, illustration, updatedAt: now } }
  if (!published) {
    const placed = await write(db, card, update)
    await record(db, placed, 'placed', user, { now, logger })
    return answer(db, placed)
  }

  let placed
  const versionId = await publishing(() =>
    publishCards(db, {
      locker,
      logger,
      mediaStore,
      oid: user.oid,
      cardId: card._id,
      now,
      cardsAs: (stored) =>
        stored.map((each) =>
          each._id === card._id ? { ...each, placement, illustration } : each
        ),
      then: async () => {
        placed = await write(db, card, update)
      }
    })
  )
  await record(db, placed, 'placed', user, { now, logger, versionId })
  return answer(db, placed)
}

/**
 * Sets what a card is about, for the filters of "Find an idea" (spec 005 research R2): its
 * delivery groups, themes, missions (the main one first) and status, as keys from the lists. For a
 * card sent for review or published. Nothing is reviewed or published: readers find the card by
 * its new values at their next search.
 */
export async function setValues(
  db,
  user,
  id,
  { revision, ...values },
  { now = new Date(), logger } = {}
) {
  const card = await findCard(db, user, id)
  if (card.status !== 'published') {
    mustBeSent(card, 'given values')
  }
  mustBeCurrent(card, revision)

  const problems = await valueProblems(db, values, card.values)
  if (problems.length > 0) {
    throw new PlaycardRefused('The card cannot have those values', 400, {
      problems
    })
  }

  const written = await write(db, card, { $set: { values, updatedAt: now } })
  await record(db, written, 'values-set', user, { now, logger })
  return answer(db, written)
}

/** The published cards with no value in use for a filter, in number order, for editors to fill. */
export async function listWithoutValue(db, filter) {
  const inUse = (await valuesInUse(db))[filter].map(({ key }) => key)
  const found = await cards(db)
    .find({ status: 'published', [`values.${filter}`]: { $nin: inUse } })
    .sort({ number: 1 })
    .toArray()
  const names = await namesFor(db, found)
  return found.map((card) => summary(card, names))
}

/** Every idea number the items use: experiments, original experiments and areas' entries. */
function numbersIn(items) {
  return items.flatMap(({ kind, data }) => {
    if (['experiment', 'originalExperiment'].includes(kind)) return [data.id]
    if (kind !== 'area') return []
    return [
      ...(data.groups ?? []).flatMap(({ entries }) =>
        entries.map(({ idea }) => idea)
      ),
      ...(data.alsoShows ?? []),
      ...(data.loop ?? []).map(({ idea }) => idea)
    ]
  })
}

const mostIdeas = 999

/** One more than the highest idea number the items or the service's cards use (R10). */
export function nextNumber(items, stored) {
  const used = [...numbersIn(items), ...stored.map(({ number }) => number)]
  const next = Math.max(0, ...used.filter(Number.isInteger)) + 1
  if (next > mostIdeas) {
    throw new PlaycardRefused('The pack has no idea numbers left', 409)
  }
  return next
}

/**
 * A new card's address: its number, two digits at least, then the words of its title, as
 * today's cards have (R10). Unique by its number; should another page have it, a suffix is added.
 */
export function addressFor(number, title, taken = new Set()) {
  const words = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  const slug = [String(number).padStart(2, '0'), words]
    .filter(Boolean)
    .join('-')
    .slice(0, 80)
    .replace(/-+$/, '')
  let path = `/experiment/${slug}`
  for (let suffix = 2; taken.has(path); suffix += 1) {
    path = `/experiment/${slug}-${suffix}`
  }
  return path
}

/** Paths no new card may take: the items' pages and old addresses, and the cards'. */
function takenPaths(items, stored) {
  return new Set([
    ...items.map(({ path }) => path).filter(Boolean),
    ...items
      .filter(({ kind }) => kind === 'oldAddress')
      .map(({ data }) => data.from),
    ...stored.map(({ path }) => path).filter(Boolean)
  ])
}

/** A publish's refusal as the card's, with its problems in the card's shape. */
async function publishing(work) {
  try {
    return await work()
  } catch (error) {
    if (!(error instanceof PublishRefused)) throw error
    throw new PlaycardRefused(error.message, error.statusCode, {
      problems: error.problems?.map(({ where, message }) => ({
        field: where,
        message
      }))
    })
  }
}

/**
 * Approves a sent card, or change, and publishes it (FR-019, FR-020). Needs card writing switched
 * on, the card placed with its drawing, and every needed field. At its first approval a card gets
 * the next free number and its address, worked out under the publish's lock so two approvals
 * cannot take the same one. An approved change replaces the published fields.
 */
export async function approvePlaycard(
  db,
  user,
  id,
  { revision },
  { now = new Date(), logger, locker, mediaStore } = {}
) {
  if (!(await isAuthoringOn(db))) {
    throw cardWritingOff()
  }
  const card = await findCard(db, user, id)
  mustBeSent(card, 'approved')
  mustBeCurrent(card, revision)

  const draft = draftOf(card)
  const problems = asProblems(
    checkFields(draft.fields, card.kept, {
      sending: true,
      previous: publishedFields(card)
    })
  )
  const parts = keptOf(card)
  problems.push(...parts.problems)
  if (!card.placement) {
    problems.push({
      field: 'placement',
      message: 'Choose where the card goes in the pack'
    })
  }
  if (!card.illustration) {
    problems.push({
      field: 'illustration',
      message: 'Choose the card’s illustration'
    })
  }
  if (problems.length > 0) {
    throw new PlaycardRefused(
      'The card cannot be approved until these are put right',
      400,
      { problems }
    )
  }

  let number = card.number
  let path = card.path
  let approved
  const versionId = await publishing(() =>
    publishCards(db, {
      locker,
      logger,
      mediaStore,
      oid: user.oid,
      cardId: card._id,
      now,
      filesFor: (paths) => filesFor(db, paths),
      cardsAs: (stored, items) => {
        const where = placementProblem(card.placement, items, card)
        if (where) {
          throw new PlaycardRefused(where, 400, {
            problems: [{ field: 'area', message: where }]
          })
        }
        number ??= nextNumber(items, stored)
        path ??= addressFor(
          number,
          draft.fields.title,
          takenPaths(items, stored)
        )
        const others = stored.filter(({ _id }) => _id !== card._id)
        const published = {
          ...card,
          status: 'published',
          fields: draft.fields,
          kept: parts.kept
        }
        delete published.change
        return [...others, { ...published, number, path }]
      },
      then: async () => {
        approved = await write(db, card, {
          $set: {
            status: 'published',
            fields: draft.fields,
            ...(card.change?.parts && {
              kept: parts.kept,
              keptParts: keptPartsOf(parts.kept)
            }),
            number,
            path,
            publishedAt: card.publishedAt ?? now,
            updatedAt: now
          },
          ...(card.change && { $unset: { change: '' } })
        })
      }
    })
  )
  await record(db, approved, 'approved', user, { now, logger, versionId })
  return answer(db, approved)
}

/**
 * Hides a published card, or shows a hidden one again (FR-032, research R13), publishing a
 * version without it or with it back. It keeps its number, address and place, so showing it
 * puts it back where it was. For an editor or an admin, so either can take a card down at once.
 */
export async function setHidden(
  db,
  user,
  id,
  { revision, hidden },
  { now = new Date(), logger, locker, mediaStore } = {}
) {
  const card = await cards(db).findOne({ _id: id })
  if (!card) {
    throw noSuchCard()
  }
  if (card.status !== 'published') {
    throw new PlaycardRefused(
      'Only a published card can be hidden or shown',
      409
    )
  }
  if ((card.hidden ?? false) === hidden) {
    throw new PlaycardRefused(
      hidden ? 'This card is already hidden' : 'This card is already shown',
      409
    )
  }
  mustBeCurrent(card, revision)

  let written
  const versionId = await publishing(() =>
    publishCards(db, {
      locker,
      logger,
      mediaStore,
      oid: user.oid,
      cardId: card._id,
      now,
      cardsAs: (stored) =>
        stored.map((each) =>
          each._id === card._id ? { ...each, hidden } : each
        ),
      then: async () => {
        written = await write(db, card, { $set: { hidden, updatedAt: now } })
      }
    })
  )
  await record(db, written, hidden ? 'hidden' : 'shown', user, {
    now,
    logger,
    versionId
  })
  return answer(db, written)
}

/**
 * What the reader's site needs to show the card as its page will look (research R7): the active
 * version's view, as GET /content/view gives it for the named items and kinds, with the card as
 * the page and listed among the experiments. The card is its draft, or the change being written,
 * so an editor sees what was sent. What the editor adds at review stays blank until then: no
 * number, area or illustration; the reader's site shows each as a placeholder. Answers null when
 * no version is active.
 */
export async function previewView(
  db,
  user,
  id,
  { named = [], kinds = [] } = {}
) {
  const card = await findCard(db, user, id)
  const parts = keptOf(card)
  // Parts that are not right yet cannot be drawn, so the published ones stand in for them
  const data = previewData(
    draftOf(card).fields,
    parts.problems.length > 0 ? card.kept : parts.kept
  )
  const placement = card.placement ?? {}

  const page = {
    kind: 'experiment',
    key: card.path?.split('/').pop() ?? `preview-${card._id}`,
    path: `/preview/cards/${card._id}`,
    ...(placement.position !== undefined && { order: placement.position }),
    data: {
      ...data,
      id: card.number ?? null,
      area: placement.area ?? null,
      role: placement.role ?? 'basic',
      example: { ...data.example, illustration: card.illustration ?? null }
    }
  }

  const view = await readActiveView(db, {
    named,
    kinds,
    page,
    files: await filesFor(db, mediaPathsIn(data))
  })
  return view && { ...view, preview: true }
}

/**
 * The card's history, newest first. Its author, editors and admins may read it; editors and
 * admins also once the card is deleted.
 */
export async function cardEvents(db, user, id) {
  const card = await cards(db).findOne({ _id: id })
  const seesAll = isEditor(user) || user.roles.includes(roles.admin)
  if (card ? !seesAll && card.authorOid !== user.oid : !seesAll) {
    throw noSuchCard()
  }

  const found = await events(db)
    .find({ cardId: id })
    .sort({ at: -1, revision: -1 })
    .toArray()
  if (!card && found.length === 0) {
    throw noSuchCard()
  }

  const oids = [...new Set(found.map(({ oid }) => oid))]
  const named = await people(db)
    .find({ _id: { $in: oids } }, { projection: { name: 1 } })
    .toArray()
  const names = new Map(named.map(({ _id, name }) => [_id, name]))

  return found.map(({ action, oid, at, revision, comments, versionId }) => ({
    action,
    who: names.get(oid) ?? null,
    at,
    revision,
    ...(comments && { comments }),
    ...(versionId && { versionId })
  }))
}

/**
 * Writes a change to the card if no one has written to it since it was read, raising its
 * revision. Answers the card as written.
 */
async function write(db, card, update) {
  const written = await cards(db).findOneAndUpdate(
    { _id: card._id, revision: card.revision },
    { ...update, $inc: { revision: 1 } },
    { returnDocument: 'after' }
  )
  if (!written) {
    throw stale()
  }
  return written
}

/**
 * Records a step in the card's history, at most one `saved` an hour per person, and sends it as
 * an audit event. The log names the card and step only, never a person.
 */
export async function record(
  db,
  card,
  action,
  user,
  { now, logger, comments, versionId }
) {
  const recentlySaved =
    action === 'saved' &&
    (await events(db).findOne({
      cardId: card._id,
      action,
      oid: user.oid,
      at: { $gt: new Date(now.getTime() - savedRecordedEvery) }
    }))

  if (!recentlySaved) {
    await events(db).insertOne({
      _id: randomUUID(),
      cardId: card._id,
      action,
      oid: user.oid,
      at: now,
      revision: card.revision,
      ...(comments && { comments }),
      ...(versionId && { versionId })
    })
  }

  audit({
    event: `playcard-${action}`,
    service: 'backend',
    oid: user.oid,
    cardId: card._id,
    ...(versionId && { versionId })
  })
  logger?.info(`Playcard ${card._id} ${action}, revision ${card.revision}`)
}
