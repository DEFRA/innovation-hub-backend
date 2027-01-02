/**
 * Paths to fields within an item's data, as the forms and the reference table write them:
 * `groups[0].entries[1].title` names one field, and `groups[].entries[].title` every such field.
 */

const steps = (path) =>
  [...path.matchAll(/([^.[\]]+)|\[(\d*)\]/g)].map(([, name, index]) =>
    name === undefined ? (index === '' ? '*' : Number(index)) : name
  )

// Names a path may never step through, as they reach past the data itself
const unsafe = new Set(['__proto__', 'constructor', 'prototype'])

const within = (value, step) =>
  value !== null &&
  typeof value === 'object' &&
  !unsafe.has(step) &&
  Object.hasOwn(value, step)
    ? value[step]
    : undefined

export function getPath(data, path) {
  return steps(path).reduce(within, data)
}

/** Sets a field whose parents are there. Setting undefined takes it out. */
export function setPath(data, path, value) {
  const all = steps(path)
  const last = all.pop()
  const parent = all.reduce(within, data)
  if (parent === null || typeof parent !== 'object' || unsafe.has(last)) {
    throw new Error(`There is no ${path} to set`)
  }
  if (value === undefined) {
    delete parent[last]
  } else {
    parent[last] = value
  }
}

/** Every field a pattern matches, as `[{ path, value }]`. A pattern without `[]` matches one. */
export function matchPaths(data, pattern) {
  let found = [{ path: '', value: data }]
  for (const step of steps(pattern)) {
    found = found.flatMap(({ path, value }) => {
      if (step === '*') {
        return Array.isArray(value)
          ? value.map((each, index) => ({
              path: `${path}[${index}]`,
              value: each
            }))
          : []
      }
      const next = within(value, step)
      return next === undefined
        ? []
        : [{ path: path ? `${path}.${step}` : String(step), value: next }]
    })
  }
  return found
}

/** A field's pattern: its path with each place in a list left open. */
export const patternOf = (path) => path.replace(/\[\d+\]/g, '[]')

/** Every string in a value, as `[{ path, value }]`. */
export function stringsIn(value, path = '') {
  if (typeof value === 'string') return [{ path, value }]
  if (Array.isArray(value)) {
    return value.flatMap((each, index) => stringsIn(each, `${path}[${index}]`))
  }
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([name, each]) =>
      stringsIn(each, path ? `${path}.${name}` : name)
    )
  }
  return []
}
