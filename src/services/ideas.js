import { cardText, filterNames, searchIdeas } from '#/content/idea-search.js'
import { findActiveContentVersion } from '#/services/content-versions.js'
import { valuesInUse } from '#/services/filters.js'

/**
 * The ideas a reader's search and choices find (spec 005 research R1). The cards are the active
 * version's, as readers see them, so drafts and hidden cards are never among them. What each is
 * about comes from its playcard, by number, so an editor's change shows at the next search.
 * Answers null when no version is active.
 */
export async function findIdeas(db, { q, ...choices } = {}) {
  const active = await findActiveContentVersion(db)
  if (!active) return null

  const [items, cards, lists] = await Promise.all([
    db
      .collection('contentItems')
      .find({
        versionId: active.id,
        kind: { $in: ['experiment', 'area'] }
      })
      .toArray(),
    db
      .collection('playcards')
      .find(
        { status: 'published', values: { $exists: true } },
        { projection: { number: 1, values: 1 } }
      )
      .toArray(),
    valuesInUse(db)
  ])

  const ofKind = (kind) => items.filter((item) => item.kind === kind)
  const areas = new Map(ofKind('area').map(({ key, data }) => [key, data.name]))
  const valuesOf = new Map(cards.map(({ number, values }) => [number, values]))
  const namesOf = Object.fromEntries(
    filterNames.map((filter) => [
      filter,
      new Map(lists[filter].map(({ key, name }) => [key, name]))
    ])
  )

  const ideas = ofKind('experiment').map(({ path, data }) => ({
    number: data.id,
    title: data.title,
    description: data.roleNote,
    path,
    area: { key: data.area, name: areas.get(data.area) },
    text: cardText(data),
    // A retired value counts as none
    values: Object.fromEntries(
      filterNames.map((filter) => [
        filter,
        (valuesOf.get(data.id)?.[filter] ?? []).filter((key) =>
          namesOf[filter].has(key)
        )
      ])
    )
  }))

  const result = searchIdeas({ ideas, lists, q, choices })
  return {
    ...result,
    ideas: result.ideas.map(({ text, values, ...idea }) => ({
      ...idea,
      values: Object.fromEntries(
        filterNames.map((filter) => [
          filter,
          values[filter].map((key) => namesOf[filter].get(key))
        ])
      )
    }))
  }
}
