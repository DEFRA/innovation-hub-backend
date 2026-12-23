import { itemData } from './card-fields.js'

/**
 * The one step that puts the service's cards into a content version's items (research R3), used
 * by publishing on the active version's items and, after the switch, by imports on a package's.
 * Pure, so it is tested without a database.
 */

// The role a new card takes from its area's layout (research R11). Sequencing and stages have
// fixed shapes and take no new cards; their cards can still be changed.
export const layoutRoles = { themes: 'basic', hub: 'flavour', wild: 'wildcard' }

// The hub draws branches for up to this many flavours, counting those it shows from other areas
export const mostFlavours = 8

/** A card whose place the items lack, such as an area a package no longer has. */
export class CardPlacementError extends Error {}

const isExperiment = (item) => item.kind === 'experiment'
const keyOf = (path) => path.split('/').pop()

const isNumbered = (card) =>
  card.status === 'published' &&
  card.number !== undefined &&
  card.path !== undefined

/** The cards a version shows: published, not hidden, with their number and address. */
const shownCards = (cards) =>
  cards.filter((card) => isNumbered(card) && !card.hidden)

/** The published cards an editor has hidden (research R13). */
const hiddenCards = (cards) =>
  cards.filter((card) => isNumbered(card) && card.hidden)

/**
 * A published card as the experiment item it becomes: its kept parts with its published fields
 * over them, numbered, placed and drawn as the editor chose. Its order is set with its area's.
 */
export function cardItem(card, titleOf = () => undefined) {
  const data = itemData(card.fields, card.kept)
  const { area, role, connected } = card.placement

  return {
    kind: 'experiment',
    key: keyOf(card.path),
    path: card.path,
    data: {
      ...data,
      id: card.number,
      area,
      role,
      example: { ...data.example, illustration: card.illustration },
      connectedIdeas: {
        ...data.connectedIdeas,
        inPack: connectedIn(data.connectedIdeas.inPack, connected, titleOf)
      }
    }
  }
}

/**
 * The ideas in the pack a card connects to (research R12): those the editor chose, by number. An
 * entry already there keeps its own words and place; one no longer chosen goes; a new one comes
 * last, with the other card's title. An entry with no number names an idea with no page, and
 * stays. A card whose choice was never made keeps its entries as they are.
 */
function connectedIn(inPack, connected, titleOf) {
  if (!connected) return inPack
  const chosen = new Set(connected)
  const kept = inPack.filter(
    ({ idea }) => idea === undefined || chosen.has(idea)
  )
  const listed = new Set(kept.map(({ idea }) => idea))
  const added = connected
    .filter((idea) => !listed.has(idea) && titleOf(idea))
    .map((idea) => ({ idea, title: titleOf(idea) }))
  return [...kept, ...added]
}

/** A list of numbers with one in it or not: kept in place, taken out, or added last. */
function withNumber(list, number, isIn) {
  if (list.includes(number) === isIn) return list
  return isIn ? [...list, number] : list.filter((each) => each !== number)
}

/**
 * The inspiration lanes, each listing the cards whose people it names (research R12): a card is
 * in the lanes its placement chooses, and in no other; a hidden card is in none, and comes back
 * to those it chose when shown again (R13). A card whose choice was never made is left where it
 * is.
 */
function withLanes(items, cards, hidden) {
  const lanes = items.filter((item) => item.kind === 'inspirationLane')
  const keys = new Set(lanes.map((lane) => lane.key))
  const choosing = cards.filter((card) => card.placement.people)
  const leaving = hidden.filter((card) => card.placement.people)
  for (const card of choosing) {
    const unknown = card.placement.people.find((key) => !keys.has(key))
    if (unknown) {
      throw new CardPlacementError(
        `Card ${card.number} names people the version lacks: ${unknown}`
      )
    }
  }
  return new Map(
    lanes.map((lane) => {
      const ideas = leaving.reduce(
        (list, card) => withNumber(list, card.number, false),
        choosing.reduce(
          (list, card) =>
            withNumber(
              list,
              card.number,
              card.placement.people.includes(lane.key)
            ),
          lane.data.ideas
        )
      )
      return [
        lane.key,
        ideas === lane.data.ideas
          ? lane
          : { ...lane, data: { ...lane.data, ideas } }
      ]
    })
  )
}

/** Every entry in a themes area's groups, in the order the page shows them. */
const entriesOf = (area) => (area.data.groups ?? []).flatMap((g) => g.entries)

/**
 * A themes area without the entries of hidden cards (research R13): showing a card again gives
 * it an entry as for a new one.
 */
function withoutEntries(area, numbers) {
  if (!entriesOf(area).some((entry) => numbers.has(entry.idea))) return area
  return {
    ...area,
    data: {
      ...area.data,
      groups: area.data.groups.map((group) => ({
        ...group,
        entries: group.entries.filter((entry) => !numbers.has(entry.idea))
      }))
    }
  }
}

/**
 * A themes area with an entry for each card placed in it that has none: in the card's group, at
 * its position, with its number, title and line. An entry already there is the area's own words,
 * so it stays as it is.
 */
function withEntries(area, cards) {
  const listed = new Set(entriesOf(area).map((entry) => entry.idea))
  const missing = cards.filter((card) => !listed.has(card.number))
  if (missing.length === 0) return area

  const composed = structuredClone(area)
  for (const card of missing) {
    const { group = 0, position } = card.placement
    const entries = composed.data.groups[group]?.entries
    if (!entries) {
      throw new CardPlacementError(
        `Card ${card.number} is placed in a group area ${area.key} lacks: ${group}`
      )
    }
    const at = Math.min(position ?? entries.length, entries.length)
    entries.splice(at, 0, {
      idea: card.number,
      title: card.fields.title,
      line: card.fields.roleNote
    })
  }
  return composed
}

/**
 * Each card's order in its area, from 0: in a themes area, where its entry is; in any other, by
 * its position, then its number.
 */
function ordersIn(area, cards) {
  const byNumber = (a, b) => a.number - b.number
  const sorted =
    area.data.template === 'themes'
      ? (() => {
          const places = new Map(
            entriesOf(area).map((entry, index) => [entry.idea, index])
          )
          return [...cards].sort(
            (a, b) => places.get(a.number) - places.get(b.number)
          )
        })()
      : [...cards].sort(
          (a, b) =>
            (a.placement.position ?? Infinity) -
              (b.placement.position ?? Infinity) || byNumber(a, b)
        )
  return new Map(sorted.map((card, order) => [card.number, order]))
}

/**
 * The items with the service's cards in place of the experiments: every `experiment` item goes,
 * and each published, shown card comes in as one, ordered in its area, with a themes area's entry
 * added where it has none. A hidden card leaves its themes entry and its lanes (research R13);
 * other references to its number stay, and the reader's site names it there without a link.
 * Returns `{ items, leftOut, hiddenPaths }`: leftOut names the keys of the experiments the items
 * had whose number no card of the service has, so nothing replaced them; hiddenPaths are the
 * addresses hidden cards keep, which an old address may still lead to.
 */
export function composeCards(items, cards) {
  const numbers = new Set(cards.map((card) => card.number))
  const leftOut = items
    .filter((item) => isExperiment(item) && !numbers.has(item.data.id))
    .map((item) => item.key)

  const shown = shownCards(cards)
  const hidden = hiddenCards(cards)
  const hiddenNumbers = new Set(hidden.map((card) => card.number))
  const areas = new Map(
    items
      .filter((item) => item.kind === 'area')
      .map((item) => [
        item.key,
        item.data.template === 'themes'
          ? withoutEntries(item, hiddenNumbers)
          : item
      ])
  )
  const inArea = new Map()
  for (const card of shown) {
    const { area } = card.placement
    if (!areas.has(area)) {
      throw new CardPlacementError(
        `Card ${card.number} is placed in an area the version lacks: ${area}`
      )
    }
    inArea.set(area, [...(inArea.get(area) ?? []), card])
  }

  const composedAreas = new Map()
  const orders = new Map()
  for (const [key, cardsHere] of inArea) {
    const area = areas.get(key)
    const composed =
      area.data.template === 'themes' ? withEntries(area, cardsHere) : area
    composedAreas.set(key, composed)
    for (const [number, order] of ordersIn(composed, cardsHere)) {
      orders.set(number, order)
    }
  }

  const titles = new Map(shown.map((card) => [card.number, card.fields.title]))
  const cardItems = [...shown]
    .sort((a, b) => a.number - b.number)
    .map((card) => ({
      ...cardItem(card, (number) => titles.get(number)),
      order: orders.get(card.number)
    }))
  const lanes = withLanes(items, shown, hidden)

  return {
    items: [
      ...items
        .filter((item) => !isExperiment(item))
        .map((item) => {
          if (item.kind === 'area') {
            return composedAreas.get(item.key) ?? areas.get(item.key)
          }
          if (item.kind === 'inspirationLane') return lanes.get(item.key)
          return item
        }),
      ...cardItems
    ],
    leftOut,
    hiddenPaths: new Set(hidden.map((card) => card.path))
  }
}

/** The flavours a hub area draws: those it shows from other areas, and its own. */
const flavoursIn = (area, items) =>
  (area.data.alsoShows ?? []).length +
  items.filter(
    (item) =>
      isExperiment(item) &&
      item.data.area === area.key &&
      item.data.role === 'flavour'
  ).length

/**
 * Where an area takes a new card (research R11), for the editor's place page: the role it gets,
 * and in a themes area its groups, each with its entries' numbers and titles, so the editor can
 * choose which the card follows. An area that takes none says why instead.
 */
export function placesIn(area, items) {
  const { template, name } = area.data
  const about = { area: area.key, name, template }

  if (!(template in layoutRoles)) {
    return {
      ...about,
      refused: `A new card cannot go in ${name}: its layout is fixed`
    }
  }
  if (template === 'hub' && flavoursIn(area, items) >= mostFlavours) {
    return {
      ...about,
      refused: `A new card cannot go in ${name}: it already shows ${mostFlavours} flavours, the most its page draws`
    }
  }
  return {
    ...about,
    role: layoutRoles[template],
    ...(template === 'themes' && {
      groups: area.data.groups.map((group) => ({
        name: group.name,
        entries: group.entries.map(({ idea, title }) => ({
          ...(idea !== undefined && { number: idea }),
          title
        }))
      }))
    })
  }
}

/**
 * Why a placement cannot be used, or undefined if it can. A card already in the area, such as a
 * published card being changed, keeps its place whatever the layout.
 */
export function placementProblem(placement, items, card = {}) {
  const area = items.find(
    (item) => item.kind === 'area' && item.key === placement.area
  )
  if (!area) {
    return 'Choose an area of the pack'
  }
  const alreadyThere = items.some(
    (item) =>
      isExperiment(item) &&
      item.data.id === card.number &&
      item.data.area === placement.area
  )
  if (alreadyThere) {
    return undefined
  }

  const places = placesIn(area, items)
  if (places.refused) {
    return places.refused
  }
  if (placement.role !== places.role) {
    return `A card in ${places.name} is a ${places.role} card`
  }
  if (places.groups) {
    const group = places.groups[placement.group]
    if (!group) {
      return `Choose a group in ${places.name}`
    }
    if (
      placement.position !== undefined &&
      (placement.position < 0 || placement.position > group.entries.length)
    ) {
      return `Choose a place in ${group.name}`
    }
  }
  return undefined
}
