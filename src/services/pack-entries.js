import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { audit } from '@defra/cdp-auditing'

import { CardPlacementError } from '#/content/compose-cards.js'
import {
  ActionRefused,
  acceptsAt,
  applyAction,
  applyFile,
  applyValues,
  differences,
  formFields,
  fromForm,
  toForm,
  videosIn
} from '#/content/entry-form.js'
import {
  entryKindNames,
  entryKinds,
  isNumbered,
  pagesOf,
  titleOf
} from '#/content/entry-kinds.js'
import { stringsIn } from '#/content/field-paths.js'
import { kinds, validateItem } from '#/content/kinds/index.js'
import { pagePath } from '#/content/kinds/fields.js'
import { mediaPathsIn } from '#/content/package.js'
import {
  referenceProblems,
  referencesIn,
  renamedWith,
  usedBy
} from '#/content/references.js'
import { findActiveContentVersion } from '#/services/content-versions.js'
import { readActiveView } from '#/services/content-items.js'
import { isEditingOn } from '#/services/editing-switch.js'
import { PublishRefused, publishCards } from '#/services/publishing.js'

/**
 * The rest of the pack, entry by entry, for editors (spec 006): one draft for each entry, shared
 * by the editors, published as a new content version, with a history that outlives old versions.
 * Playcards are not entries: they have their own form and review.
 */
const drafts = (db) => db.collection('packDrafts')
const changes = (db) => db.collection('packChanges')
const files = (db) => db.collection('packFiles')

/** A step the rules refuse, as the card routes' refusals are. */
export class EntryRefused extends Error {
  constructor(message, statusCode, { problems, stale, usedBy: uses } = {}) {
    super(message)
    this.statusCode = statusCode
    this.problems = problems
    this.stale = stale
    this.usedBy = uses
  }
}

const noSuchEntry = () => new EntryRefused('No such entry', 404)
const stale = () =>
  new EntryRefused(
    'Someone else changed this after you opened it, so your changes were not saved',
    409,
    { stale: true }
  )
const idOf = ({ kind, key }) => `${kind}/${key}`

export async function createPackIndexes(db) {
  await changes(db).createIndex({ kind: 1, key: 1, at: -1 })
  await changes(db).createIndex({ 'media.path': 1 })
  await changes(db).createIndex({ 'media.key': 1 })
}

// --- Reading -----------------------------------------------------------------------------------

/** The active version's items, as a package holds them. */
export async function activePack(db) {
  const active = await findActiveContentVersion(db)
  if (!active) throw new EntryRefused('No content version is active', 409)
  const found = await db
    .collection('contentItems')
    .find({ versionId: active.id })
    .sort({ kind: 1, order: 1, key: 1 })
    .toArray()
  return found.map(({ kind, key, path, order, data }) => ({
    kind,
    key,
    ...(path !== undefined && { path }),
    ...(order !== undefined && { order }),
    data
  }))
}

async function nameOfPeople(db, oids) {
  const found = await db
    .collection('people')
    .find({ _id: { $in: [...new Set(oids)] } }, { projection: { name: 1 } })
    .toArray()
  const names = new Map(found.map(({ _id, name }) => [_id, name]))
  return (oid) => names.get(oid) ?? null
}

/**
 * Names a form as it is now. A page sends back the one it was opened with, so a save is refused if
 * anything was saved or published since, even where there is no draft to have a revision.
 */
const nameOfForm = (form) =>
  createHash('sha256').update(JSON.stringify(form)).digest('hex').slice(0, 32)

/** An entry as it is to be, from its draft's form, and what is wrong with the form. */
function entryFrom(draft, items) {
  const options = optionsFor(items, draft.kind)
  const { data, problems } = fromForm(draft.kind, draft.form, options)
  const published = find(items, draft)
  const { pathFor } = kinds[draft.kind]
  const path =
    published?.path ?? draft.path ?? (pathFor ? pathFor(draft.key) : undefined)
  const order = published?.order ?? draft.order
  return {
    item: {
      kind: draft.kind,
      key: draft.key,
      ...(path !== undefined && { path }),
      ...(order !== undefined && { order }),
      data
    },
    problems
  }
}

/** What a form of this kind needs from the rest of the pack: what each field may name. */
export const optionsFor = (items, kind) => ({
  choices: referencesIn(items).chooser(kind)
})

const find = (items, { kind, key }) =>
  items.find((item) => item.kind === kind && item.key === key)

const replaced = (items, item) => [
  ...items.filter((each) => idOf(each) !== idOf(item)),
  item
]

/** Every entry, by kind, in order. With `q`, only those with every word, in a title or its text. */
export async function listEntries(db, { q = '', kind } = {}) {
  const [items, found] = await Promise.all([
    activePack(db),
    drafts(db).find().toArray()
  ])
  const name = await nameOfPeople(
    db,
    found.map(({ updatedBy }) => updatedBy)
  )
  const draftOf = new Map(found.map((draft) => [draft._id, draft]))
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)

  return entryKindNames
    .filter((each) => !kind || each === kind)
    .map((each) => {
      const published = items.filter((item) => item.kind === each)
      const started = found
        .filter((draft) => draft.kind === each && draft.isNew)
        .map((draft) => ({
          kind: draft.kind,
          key: draft.key,
          data: draft.form,
          isNew: true
        }))
      const entries = [...published, ...started]
        .map((item) => ({ item, title: titleOf(item, items) }))
        .filter(({ item, title }) => {
          const text = [
            title,
            ...stringsIn(item.data).map(({ value }) => value)
          ]
            .join(' ')
            .toLowerCase()
          return words.every((word) => text.includes(word))
        })
        .map(({ item, title }) => {
          const draft = draftOf.get(idOf(item))
          return {
            kind: item.kind,
            key: item.key,
            title,
            pages: pagesOf(item, items),
            ...(item.isNew && { isNew: true }),
            ...(draft && {
              draft: { at: draft.updatedAt, by: name(draft.updatedBy) }
            })
          }
        })
      const {
        name: kindName,
        one,
        open = false,
        ordered = false
      } = entryKinds[each]
      return {
        kind: each,
        name: kindName,
        one,
        open,
        ordered,
        byNumber: isNumbered(each),
        entries
      }
    })
    .filter(({ entries, kind: each }) => entries.length > 0 || each === kind)
}

/** One entry with its form, from its draft if it has one. */
export async function getEntry(db, { kind, key }) {
  const [items, draft] = await Promise.all([
    activePack(db),
    drafts(db).findOne({ _id: `${kind}/${key}` })
  ])
  return entryView(db, items, { kind, key }, draft)
}

async function entryView(db, items, { kind, key }, draft) {
  const published = find(items, { kind, key })
  if (!entryKinds[kind] || (!published && !draft)) throw noSuchEntry()

  const form = draft?.form ?? toForm(kind, published.data)
  const shown = published ?? { kind, key, data: form, path: draft.path }
  const list = items.filter((item) => item.kind === kind)
  const place = list.findIndex((item) => item.key === key)
  const name = draft && (await nameOfPeople(db, [draft.updatedBy]))
  const {
    name: kindName,
    one,
    open = false,
    ordered = false
  } = entryKinds[kind]

  return {
    kind,
    key,
    kindName,
    one,
    open,
    title: titleOf(shown, items),
    published: Boolean(published),
    pages: pagesOf(shown, items),
    ...(ordered && published && { place: place + 1, of: list.length }),
    usedBy: published
      ? usedBy(items, published).map((id) => described(items, id))
      : [],
    revision: draft?.revision ?? 0,
    seen: nameOfForm(form),
    draft: draft
      ? {
          at: draft.updatedAt,
          by: name(draft.updatedBy),
          isNew: Boolean(draft.isNew),
          changedSince: hasMoved(draft, published)
        }
      : null,
    fields: formFields(kind, form, optionsFor(items, kind)),
    editing: await isEditingOn(db)
  }
}

/** An entry named by its `kind/key`, for a link to it: a playcard is changed on its own page. */
function described(items, id) {
  const [kind, key] = id.split('/')
  const item = find(items, { kind, key })
  return {
    kind,
    key,
    title: kind === 'experiment' ? item.data.title : titleOf(item, items),
    kindName: entryKinds[kind]?.name ?? 'Playcards'
  }
}

const hasMoved = (draft, published) =>
  !isDeepStrictEqual(draft.base ?? null, published?.data ?? null)

// --- Drafts ------------------------------------------------------------------------------------

/** A form with what was typed, and then a list's button pressed. */
export function changedForm(kind, form, { values, action }, options) {
  const typed = applyValues(kind, form, values, options)
  if (!action) return typed
  return allowed(action.path, () => applyAction(kind, typed, action, options))
}

/** Does an action on a form, a refusal becoming a problem at its field. */
export function allowed(field, act) {
  try {
    return act()
  } catch (error) {
    if (!(error instanceof ActionRefused)) throw error
    throw new EntryRefused(error.message, 400, {
      problems: [{ field, message: error.message }]
    })
  }
}

/** Saves what was typed, then does a list's button, if one was pressed. */
export async function saveDraft(
  db,
  user,
  { kind, key },
  { revision, seen, values, action },
  { now = new Date() } = {}
) {
  const _id = `${kind}/${key}`
  const [items, draft] = await Promise.all([
    activePack(db),
    drafts(db).findOne({ _id })
  ])
  const published = find(items, { kind, key })
  if (!entryKinds[kind] || (!published && !draft)) throw noSuchEntry()

  const options = optionsFor(items, kind)
  const was = draft?.form ?? toForm(kind, published.data)
  if ((draft?.revision ?? 0) !== revision || nameOfForm(was) !== seen) {
    throw stale()
  }
  const form = changedForm(kind, was, { values, action }, options)
  // Nothing was changed, so there is nothing to keep
  if (!draft && isDeepStrictEqual(form, was)) {
    return entryView(db, items, { kind, key }, null)
  }

  const saved = await writeDraft(db, user, draft, {
    _id,
    kind,
    key,
    form,
    base: draft ? draft.base : published.data,
    now
  })
  return entryView(db, items, { kind, key }, saved)
}

/**
 * Writes a draft over the one that was read, or a first one. Answers it. Refused as stale if
 * another editor's was written in between.
 */
export async function writeDraft(db, user, draft, { _id, now, ...fields }) {
  const next = {
    ...draft,
    ...fields,
    _id,
    revision: (draft?.revision ?? 0) + 1,
    updatedAt: now,
    updatedBy: user.oid
  }
  if (!draft) {
    try {
      await drafts(db).insertOne(next)
    } catch (error) {
      if (error.code === 11000) throw stale()
      throw error
    }
    return next
  }
  const { matchedCount } = await drafts(db).replaceOne(
    { _id, revision: draft.revision },
    next
  )
  if (matchedCount === 0) throw stale()
  return next
}

/** Puts an uploaded file in an entry's draft, starting one if there is none. */
export async function putFileInDraft(
  db,
  user,
  { kind, key },
  target,
  file,
  { now = new Date() } = {}
) {
  const _id = `${kind}/${key}`
  const [items, draft] = await Promise.all([
    activePack(db),
    drafts(db).findOne({ _id })
  ])
  const published = find(items, { kind, key })
  if (!published && !draft) throw noSuchEntry()
  const form = allowed(target.path, () =>
    applyFile(
      kind,
      draft?.form ?? toForm(kind, published.data),
      target,
      file,
      optionsFor(items, kind)
    )
  )
  await writeDraft(db, user, draft, {
    _id,
    kind,
    key,
    form,
    base: draft ? draft.base : published.data,
    now
  })
}

/** What a file for an entry's field may be, as extensions. */
export async function draftAccepts(db, { kind, key }, target) {
  const [items, draft] = await Promise.all([
    activePack(db),
    drafts(db).findOne({ _id: `${kind}/${key}` })
  ])
  const published = find(items, { kind, key })
  if (!entryKinds[kind] || (!published && !draft)) throw noSuchEntry()
  const form = draft?.form ?? toForm(kind, published.data)
  return allowed(target.path, () =>
    acceptsAt(kind, form, target, optionsFor(items, kind))
  )
}

async function currentDraft(db, { kind, key }, revision) {
  const draft = await drafts(db).findOne({ _id: `${kind}/${key}` })
  if (!draft) throw noSuchEntry()
  if (revision !== undefined && draft.revision !== revision) throw stale()
  return draft
}

export async function discardDraft(db, entry, { revision }) {
  const draft = await currentDraft(db, entry, revision)
  const { deletedCount } = await drafts(db).deleteOne({
    _id: draft._id,
    revision
  })
  if (deletedCount === 0) throw stale()
}

/** Keeps a draft whose entry was published again under it: it now begins from that. */
export async function keepDraft(
  db,
  user,
  entry,
  { revision },
  { now = new Date() } = {}
) {
  const draft = await currentDraft(db, entry, revision)
  const items = await activePack(db)
  await writeDraft(db, user, draft, {
    _id: draft._id,
    base: find(items, entry)?.data ?? null,
    now
  })
  return getEntry(db, entry)
}

// What a new entry holds before anything is typed, where its schema needs more than a blank
const startsWith = {
  canvas: () => ({ colour: 'cream' }),
  scoredItem: (items) => ({
    scores: Object.fromEntries(
      (
        items.find(({ kind }) => kind === 'investment')?.data.criteria ?? []
      ).map(({ key }) => [key, ''])
    )
  })
}
const namingFields = ['name', 'title', 'label', 'outcome', 'from']

const slug = (name) =>
  name
    .normalize('NFKD')
    .replace(/[^\p{Letter}\p{Number}\s-]/gu, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60)

/** Starts a new entry of an open kind, as a draft: by its name, or its idea's number. */
export async function startEntry(
  db,
  user,
  { kind, name },
  { now = new Date() } = {}
) {
  if (!entryKinds[kind]?.open) {
    throw new EntryRefused('Entries of this kind are not added here', 400)
  }
  const items = await activePack(db)
  const problem = (message, statusCode = 400) => {
    throw new EntryRefused(message, statusCode, {
      problems: [{ field: 'name', message }]
    })
  }

  let key
  let form = startsWith[kind]?.(items) ?? {}
  if (isNumbered(kind)) {
    key = String(Number(name))
    if (!items.some(({ data }) => data.id === Number(name))) {
      problem('Choose an idea in the pack')
    }
  } else if (kind === 'oldAddress') {
    if (pagePath.validate(name).error || name === '/') {
      problem('Enter an address on the Hub, such as /experiment/an-old-name')
    }
    key = kinds.oldAddress.key({ from: name })
    form = { from: name }
  } else {
    key = slug(name)
    if (!key) problem('Enter a name with letters or numbers in it')
    const described = kinds[kind].data.describe().keys
    form = {
      ...form,
      [namingFields.find((field) => field in described)]: name
    }
  }
  if (find(items, { kind, key })) {
    problem('There is already one of these', 409)
  }

  const orders = items
    .filter((item) => item.kind === kind)
    .map(({ order }) => order)
    .filter((order) => order !== undefined)
  try {
    await writeDraft(db, user, null, {
      _id: `${kind}/${key}`,
      kind,
      key,
      isNew: true,
      form,
      base: null,
      ...(orders.length > 0 && { order: Math.max(...orders) + 1 }),
      now
    })
  } catch (error) {
    if (error.stale) problem('Someone has already started one of these', 409)
    throw error
  }
  return { kind, key }
}

// --- Checking ----------------------------------------------------------------------------------

const placeholders = (text) =>
  [...String(text).matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map(([, name]) => name)
const placedIn = (text) =>
  [...String(text).matchAll(/^\[\[(video|diagram):[^\]]*\]\]$/gm)].map(
    ([marker]) => marker
  )

/** Values a page works out that the draft lost, and diagrams and videos it no longer shows. */
function lost(before, after) {
  const now = new Map(stringsIn(after).map(({ path, value }) => [path, value]))
  const problems = []
  const warnings = []
  for (const { path, value } of stringsIn(before)) {
    const text = now.get(path) ?? ''
    for (const name of placeholders(value)) {
      if (!placeholders(text).includes(name)) {
        problems.push({
          field: path,
          message: `Put {{${name}}} back: the page works it out and shows it there`
        })
      }
    }
    for (const marker of placedIn(value)) {
      if (!placedIn(text).includes(marker)) {
        warnings.push(
          marker.startsWith('[[video')
            ? 'A video is taken out or changed'
            : 'A diagram is taken out'
        )
      }
    }
  }
  return { problems, warnings }
}

/** The problems a change brings: those of the changed version that were not there before. */
function broughtProblems({ before, items, cards, hiddenPaths }) {
  const hidden = {
    hiddenNumbers: new Set(
      cards.filter((card) => card.hidden).map((card) => card.number)
    ),
    hiddenPaths
  }
  const were = new Set(referenceProblems(before, hidden).map(({ id }) => id))
  return referenceProblems(items, hidden).filter(({ id }) => !were.has(id))
}

const hiddenCards = (db) =>
  db
    .collection('playcards')
    .find({ hidden: true, number: { $exists: true } })
    .toArray()

/** What publishing a draft would do: its problems, each change, and what to look at twice. */
export async function checkDraft(db, entry) {
  const draft = await currentDraft(db, entry)
  const [pack, hidden, undone] = await Promise.all([
    activePack(db),
    hiddenCards(db),
    undoneCards(db)
  ])
  const {
    item: _,
    renames: __,
    ...checked
  } = inspect(pack, draft, hidden, undone)
  return checked
}

function inspect(items, draft, hidden, undone = false) {
  const published = find(items, draft)
  const { item, problems: typed } = entryFrom(draft, items)
  const problems = [...typed]
  const warnings = []

  if (published) {
    const missing = lost(toForm(draft.kind, published.data), draft.form)
    problems.push(...missing.problems)
    warnings.push(...missing.warnings)
  }
  if (problems.length === 0) {
    problems.push(
      ...validateItem(item).map(({ field, message }) => ({
        field: field.replace(/^data\.?/, '').replace(/\.(\d+)/g, '[$1]'),
        message
      }))
    )
  }
  const renames =
    problems.length === 0 ? renamedWith(items, draft, item.data.name) : []
  if (problems.length === 0) {
    const after = renames.reduce(replaced, replaced(items, item))
    problems.push(
      ...broughtProblems({
        before: items,
        items: after,
        cards: hidden,
        hiddenPaths: new Set(hidden.map(({ path }) => path))
      }).map(({ where, field, message }) => ({
        field: where === idOf(draft) ? field : '',
        message:
          where === idOf(draft)
            ? message
            : `${described(after, where).title}: ${message}`
      }))
    )
  }
  if (renames.length > 0) {
    warnings.push(
      `Its new name is also used in ${renames.length} other ${renames.length === 1 ? 'entry' : 'entries'} that name it`
    )
  }
  if (undone) {
    warnings.push(
      'An earlier version of the pack is active. Publishing this also brings back the latest playcards'
    )
  }

  const options = optionsFor(items, draft.kind)
  return {
    problems,
    warnings: [...new Set(warnings)],
    changes:
      typed.length === 0
        ? differences(draft.kind, published?.data, item.data, options)
        : [],
    silentVideos: silentVideos(published?.data, draft),
    changedSince: hasMoved(draft, published),
    revision: draft.revision,
    item,
    renames
  }
}

/** Videos the draft brings with no captions: the editor must say they have no speech. */
function silentVideos(published, draft) {
  const had = new Set(published ? mediaPathsIn(published) : [])
  return stringsIn(draft.form)
    .flatMap(({ value }) => videosIn(value))
    .filter(({ media, captions }) => !captions && !had.has(media))
    .map(({ media }) => media)
}

/** Whether the active version is older than the newest, so an admin has undone something. */
async function undoneCards(db) {
  const [active, newest] = await Promise.all([
    findActiveContentVersion(db),
    db
      .collection('contentVersions')
      .findOne({ status: 'complete' }, { sort: { createdAt: -1 } })
  ])
  return Boolean(active && newest && active.id !== newest._id)
}

/**
 * A page's view with a draft in place, in the shape of `readActiveView`. Refused with 409 if the
 * draft has problems, as its page could not be drawn.
 */
export async function draftView(
  db,
  entry,
  { path, named = [], kinds: whole = [] }
) {
  const draft = await currentDraft(db, entry)
  const items = await activePack(db)
  const { item, problems } = entryFrom(draft, items)
  if (problems.length > 0 || validateItem(item).length > 0) {
    throw new EntryRefused('The draft has problems to put right first', 409)
  }
  const overlay = [item, ...renamedWith(items, draft, item.data.name)]
  const view = await readActiveView(db, {
    path,
    named,
    kinds: whole,
    overlay,
    files: await filesFor(
      db,
      overlay.flatMap(({ data }) => mediaPathsIn(data))
    )
  })
  return (
    view && {
      ...view,
      preview: true,
      entry: { kind: entry.kind, key: entry.key }
    }
  )
}

// --- Publishing --------------------------------------------------------------------------------

/** The files at these paths that editors uploaded, or that an entry's history kept. */
export async function filesFor(db, paths) {
  if (paths.length === 0) return []
  const [uploaded, kept] = await Promise.all([
    files(db)
      .find({ _id: { $in: paths } })
      .toArray(),
    changes(db)
      .aggregate([
        { $match: { 'media.path': { $in: paths } } },
        { $unwind: '$media' },
        { $match: { 'media.path': { $in: paths } } },
        { $group: { _id: '$media.path', file: { $first: '$media' } } }
      ])
      .toArray()
  ])
  const found = new Map(kept.map(({ _id, file }) => [_id, file]))
  for (const { _id, key, contentType, size } of uploaded) {
    found.set(_id, { path: _id, key, contentType, size })
  }
  return [...found.values()]
}

/**
 * Publishes a change to the pack's entries as a new version, and records each entry it changed.
 * `changeTo` answers, from the active items, `{ items, action, entry }`; it may throw to refuse.
 */
async function publishChange(
  db,
  user,
  entry,
  changeTo,
  { locker, logger, mediaStore, now = new Date(), done = async () => {} }
) {
  if (!(await isEditingOn(db))) {
    throw new EntryRefused(
      'Editing is not switched on yet. An admin switches it on, once the content has been imported for the last time',
      409
    )
  }
  const hidden = await hiddenCards(db)
  let action
  try {
    await publishCards(db, {
      locker,
      logger,
      mediaStore,
      oid: user.oid,
      entry: idOf(entry),
      now,
      itemsAs(items) {
        const changed = changeTo(items, hidden)
        action = changed.action
        return changed.items
      },
      checkWith: broughtProblems,
      filesFor: (paths) => filesFor(db, paths),
      async then(versionId, { before, items, media }) {
        const ours = (list) => list.filter(({ kind }) => entryKinds[kind])
        await recordChanges(db, user, {
          entry,
          action,
          before: ours(before),
          after: ours(items),
          media,
          versionId,
          now
        })
        await done()
      }
    })
  } catch (error) {
    if (error instanceof CardPlacementError) {
      throw new EntryRefused(error.message, 400, {
        problems: [{ field: '', message: error.message }]
      })
    }
    if (!(error instanceof PublishRefused)) throw error
    throw new EntryRefused(error.message, error.statusCode, {
      problems: error.problems?.map(({ where, field = '', message }) => ({
        field: where === idOf(entry) ? field : '',
        message
      }))
    })
  }

  audit({
    event: 'pack-entry-published',
    service: 'backend',
    oid: user.oid,
    entry: idOf(entry),
    action
  })
}

/** Writes a history entry for each item that differs between two versions. */
async function recordChanges(
  db,
  user,
  { entry, action, before, after, media, versionId, now }
) {
  const was = new Map(before.map((item) => [idOf(item), item]))
  const is = new Map(after.map((item) => [idOf(item), item]))
  const filesAt = new Map(media.map((file) => [file.path, file]))

  const records = [...new Set([...was.keys(), ...is.keys()])]
    .filter((id) => !isDeepStrictEqual(was.get(id), is.get(id)))
    .map((id) => {
      const [old = null, next = null] = [was.get(id), is.get(id)]
      const item = next ?? old
      const paths = [
        ...new Set([old, next].flatMap((each) => mediaPathsIn(each?.data)))
      ]
      return {
        _id: randomUUID(),
        kind: item.kind,
        key: item.key,
        title: titleOf(item, next ? after : before),
        action:
          id === idOf(entry)
            ? action
            : action === 'moved'
              ? 'moved'
              : 'renamed-with',
        before: old,
        after: next,
        media: paths
          .map((path) => filesAt.get(path))
          .filter(Boolean)
          .map(({ path, key, contentType, size }) => ({
            path,
            key,
            contentType,
            size
          })),
        versionId,
        at: now,
        by: user.oid
      }
    })
  if (records.length > 0) await changes(db).insertMany(records)
}

export async function publishDraft(
  db,
  user,
  entry,
  { revision, noSpeech = false },
  using
) {
  const draft = await currentDraft(db, entry, revision)

  await publishChange(
    db,
    user,
    entry,
    (items, hidden) => {
      const checked = inspect(items, draft, hidden)
      if (checked.changedSince) {
        throw new EntryRefused(
          'This was published again after the draft was started. Look at what changed, then keep your draft or discard it',
          409
        )
      }
      if (checked.problems.length > 0) {
        throw new EntryRefused('There are problems to put right', 400, {
          problems: checked.problems
        })
      }
      if (checked.silentVideos.length > 0 && !noSpeech) {
        throw new EntryRefused('A video has no captions', 400, {
          problems: [
            {
              field: 'noSpeech',
              message: 'Add captions to the video, or say that it has no speech'
            }
          ]
        })
      }
      const published = find(items, draft)
      if (isDeepStrictEqual(published, checked.item)) {
        throw new EntryRefused('There is nothing to publish', 409)
      }
      return {
        action: draft.restoredFrom
          ? 'restored'
          : published
            ? 'changed'
            : 'added',
        items: checked.renames.reduce(replaced, replaced(items, checked.item))
      }
    },
    {
      ...using,
      async done() {
        const { deletedCount } = await drafts(db).deleteOne({
          _id: draft._id,
          revision
        })
        if (deletedCount === 0) throw stale()
      }
    }
  )
}

/** Takes an entry out of the pack. Refused while anything still names it. */
export async function removeEntry(db, user, entry, using) {
  if (!entryKinds[entry.kind]?.open) {
    throw new EntryRefused('Entries of this kind are not removed here', 400)
  }
  await publishChange(
    db,
    user,
    entry,
    (items) => {
      const item = find(items, entry)
      if (!item) throw noSuchEntry()
      const uses = usedBy(items, item)
      if (uses.length > 0) {
        throw new EntryRefused('Other parts of the pack still use this', 409, {
          usedBy: uses.map((id) => described(items, id))
        })
      }
      return {
        action: 'removed',
        items: items.filter((each) => each !== item)
      }
    },
    {
      ...using,
      done: () => drafts(db).deleteOne({ _id: idOf(entry) })
    }
  )
}

/** Moves an entry one place up or down its kind's list. */
export async function moveEntry(db, user, entry, { direction }, using) {
  if (!entryKinds[entry.kind]?.ordered) {
    throw new EntryRefused('Entries of this kind have no order', 400)
  }
  await publishChange(
    db,
    user,
    entry,
    (items) => {
      const list = items
        .filter(({ kind }) => kind === entry.kind)
        .sort(
          (a, b) =>
            (a.order ?? -1) - (b.order ?? -1) || a.key.localeCompare(b.key)
        )
      const at = list.findIndex(({ key }) => key === entry.key)
      if (at === -1) throw noSuchEntry()
      const to = direction === 'up' ? at - 1 : at + 1
      if (to < 0 || to >= list.length) {
        throw new EntryRefused('It is already at that end of the list', 409)
      }
      ;[list[at], list[to]] = [list[to], list[at]]
      const orders = new Map(list.map((item, order) => [idOf(item), order]))
      return {
        action: 'moved',
        items: items.map((item) =>
          orders.has(idOf(item))
            ? { ...item, order: orders.get(idOf(item)) }
            : item
        )
      }
    },
    using
  )
}

// --- History -----------------------------------------------------------------------------------

/** An entry's published changes, newest first. */
export async function entryHistory(db, { kind, key }) {
  const found = await changes(db)
    .find({ kind, key }, { projection: { before: 0, after: 0, media: 0 } })
    .sort({ at: -1 })
    .toArray()
  const name = await nameOfPeople(
    db,
    found.map(({ by }) => by)
  )
  return found.map(({ _id, action, title, at, by }) => ({
    id: _id,
    action,
    title,
    at,
    by: name(by)
  }))
}

async function findChange(db, { kind, key }, id) {
  const change = await changes(db).findOne({ _id: id, kind, key })
  if (!change) throw noSuchEntry()
  return change
}

/** One change, field by field. */
export async function entryChange(db, entry, id) {
  const change = await findChange(db, entry, id)
  const options = optionsFor(await activePack(db), entry.kind)
  const name = await nameOfPeople(db, [change.by])
  return {
    id,
    action: change.action,
    title: change.title,
    at: change.at,
    by: name(change.by),
    canRestoreBefore: Boolean(change.before),
    canRestoreAfter: Boolean(change.after),
    changes: differences(
      entry.kind,
      change.before?.data,
      change.after?.data,
      options
    )
  }
}

/**
 * Starts a draft from an entry as it was before or after a change, to preview and publish like any
 * other. Refused while the entry has a draft.
 */
export async function restoreEntry(
  db,
  user,
  entry,
  id,
  { state },
  { now = new Date() } = {}
) {
  const change = await findChange(db, entry, id)
  const item = change[state]
  if (!item) throw noSuchEntry()
  const _id = idOf(entry)
  if (await drafts(db).findOne({ _id })) {
    throw new EntryRefused(
      'This has a draft. Publish it or discard it first',
      409
    )
  }
  const published = find(await activePack(db), entry)
  if (published && isDeepStrictEqual(published.data, item.data)) {
    throw new EntryRefused('This is how it is now', 409)
  }
  await writeDraft(db, user, null, {
    _id,
    kind: entry.kind,
    key: entry.key,
    form: toForm(entry.kind, item.data),
    base: published?.data ?? null,
    restoredFrom: id,
    ...(!published && {
      isNew: true,
      ...(item.path !== undefined && { path: item.path }),
      ...(item.order !== undefined && { order: item.order })
    }),
    now
  })
  return getEntry(db, entry)
}
