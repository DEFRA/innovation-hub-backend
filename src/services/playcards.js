import { randomUUID } from 'node:crypto'
import { audit } from '@defra/cdp-auditing'

import {
  cardFields,
  checkFields,
  fieldsFor,
  formFor,
  isNeeded,
  missingFields,
  newCardKept,
  previewData,
  setAt
} from '#/content/card-fields.js'
import { readActiveView } from '#/services/content-items.js'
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

function mustBeEditable(card) {
  const { status } = draftOf(card)
  if (editable.includes(status)) {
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
  mustBeEditable(card)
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
  const problems = checkFields(draft.fields, card.kept, { sending: true })
  if (problems.length > 0) {
    throw new PlaycardRefused(
      'The card cannot be sent until these are put right',
      400,
      { problems: asProblems(problems) }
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
  const data = previewData(draftOf(card).fields, card.kept)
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

  const view = await readActiveView(db, { named, kinds, page })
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
