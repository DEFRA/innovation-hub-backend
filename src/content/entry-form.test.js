import { readFile } from 'node:fs/promises'

import {
  applyAction,
  applyFile,
  applyValues,
  differences,
  formFields,
  fromForm,
  labelFor,
  toForm,
  videosIn,
  withVideo
} from './entry-form.js'
import { entryKindNames, pagesOf, titleOf } from './entry-kinds.js'
import {
  referenceProblems,
  referencesIn,
  renamedWith,
  usedBy
} from './references.js'

const { items } = JSON.parse(
  await readFile(new URL('../fixtures/content/items.json', import.meta.url))
)
const of = (kind) => items.find((item) => item.kind === kind)
const optionsOf = (kind) => ({ choices: referencesIn(items).chooser(kind) })

/** What a browser sends for a form as it was shown. */
function sentFor(fields, sent = {}) {
  for (const field of fields) {
    if (field.fields) sentFor(field.fields, sent)
    else if (field.items) {
      field.items.forEach((each) => sentFor(each.fields, sent))
    } else if (field.type === 'yesno') {
      if (field.value) sent[field.path] = 'yes'
    } else if (field.type !== 'media') {
      sent[field.path] = field.value.replaceAll('\n', '\r\n')
      if (field.decoration) sent[`${field.path}#decoration`] = 'yes'
    }
  }
  return sent
}

const all = (fields) =>
  fields.flatMap((field) => [
    field,
    ...all(field.fields ?? []),
    ...(field.items ?? []).flatMap((each) => all(each.fields))
  ])

describe('a form for any kind of content', () => {
  test.each(entryKindNames)('sends every %s back as it was', (kind) => {
    const options = optionsOf(kind)
    for (const item of items.filter((each) => each.kind === kind)) {
      const form = toForm(kind, item.data)
      const sent = sentFor(formFields(kind, form, options))

      const back = fromForm(
        kind,
        applyValues(kind, form, sent, options),
        options
      )

      expect(back.problems).toEqual([])
      expect(back.data).toEqual(item.data)
      expect(differences(kind, item.data, back.data, options)).toEqual([])
    }
  })

  test('gives every field shown a name, and none twice by address', () => {
    for (const item of items.filter(({ kind }) => kind !== 'experiment')) {
      const fields = all(
        formFields(
          item.kind,
          toForm(item.kind, item.data),
          optionsOf(item.kind)
        )
      )
      const paths = fields.map(({ path }) => path)
      expect(new Set(paths).size).toBe(paths.length)
      expect(fields.every(({ label }) => label)).toBe(true)
    }
  })

  test('says which needed field is blank, by its path', () => {
    const { data } = of('capability')
    const { problems } = fromForm('capability', {
      ...toForm('capability', data),
      name: ' '
    })
    expect(problems).toEqual([{ field: 'name', message: 'Enter name' }])
  })

  test('takes a field the page did not show as unsent', () => {
    const form = toForm('originalExperiment', of('originalExperiment').data)
    expect(
      applyValues('originalExperiment', form, { id: '99', __proto__: { a: 1 } })
    ).toEqual(form)
  })

  test('adds, moves and removes items of a list, a blank one being left out', () => {
    const { data } = of('visionOutcome')
    const options = optionsOf('visionOutcome')
    const list = 'people'
    const form = toForm('visionOutcome', data)
    const added = applyAction(
      'visionOutcome',
      form,
      { type: 'add', path: list },
      options
    )

    expect(added.people).toHaveLength(data.people.length + 1)
    expect(fromForm('visionOutcome', added, options).data).toEqual(data)
    const up = applyAction(
      'visionOutcome',
      added,
      { type: 'up', path: `people[${data.people.length}]` },
      options
    )
    expect(up.people.at(-1)).toBe(data.people.at(-1))
    expect(
      applyAction(
        'visionOutcome',
        added,
        { type: 'remove', path: `people[${data.people.length}]` },
        options
      )
    ).toEqual(form)
  })

  test('refuses to lengthen a list the page is built around', () => {
    const form = toForm('investment', of('investment').data)
    expect(() =>
      applyAction('investment', form, { type: 'add', path: 'quadrants' })
    ).toThrow('This list cannot be changed here')
  })

  test('puts a file in its field, and refuses one where none goes', () => {
    const item = items.find(
      ({ kind, data }) =>
        kind === 'page' && Object.keys(data.media ?? {}).length
    )
    const form = toForm('page', item.data)
    const field = all(formFields('page', form)).find(
      ({ type }) => type === 'media'
    )
    const changed = applyFile(
      'page',
      form,
      { path: field.path },
      {
        path: 'media/uploads/new.png'
      }
    )
    expect(JSON.stringify(changed)).toContain('media/uploads/new.png')
    const text = all(formFields('page', form)).find(
      ({ type }) => type === 'text'
    )
    expect(() =>
      applyFile(
        'page',
        form,
        { path: text.path },
        { path: 'media/uploads/a.png' }
      )
    ).toThrow('A file cannot be put here')
  })

  test('changes one part of one video in some prose', () => {
    const prose =
      'Before.\n\n[[video: media/a.mp4 | captions: media/a.vtt]]\n\nAfter.'
    const changed = withVideo(prose, 0, 'poster', 'media/a.png')
    expect(videosIn(changed)).toEqual([
      { media: 'media/a.mp4', poster: 'media/a.png', captions: 'media/a.vtt' }
    ])
    expect(videosIn(withVideo('Words.', 0, 'media', 'media/b.mp4'))).toEqual([
      { media: 'media/b.mp4' }
    ])
  })

  test('words a field name plainly', () => {
    expect(labelFor('text.navStoriesLinkText')).toBe('Menu stories link text')
  })
})

describe('what entries name', () => {
  test('finds nothing new wrong in the made-up pack, and names every entry', () => {
    // The made-up canvases share their few ideas, and one original names an idea not made up
    const known = ['canvas', 'setAside', 'originalExperiment']
    expect(
      referenceProblems(items).filter(
        ({ where }) => !known.includes(where.split('/')[0])
      )
    ).toEqual([])
    for (const item of items.filter(({ kind }) => kind !== 'experiment')) {
      expect(titleOf(item, items)).toBeTruthy()
      expect(pagesOf(item, items)).toBeInstanceOf(Array)
    }
  })

  test('finds what uses an entry, and the problem if it goes', () => {
    const person = items.find(
      (item) => item.kind === 'inspirationPerson' && usedBy(items, item).length
    )
    const without = items.filter((item) => item !== person)
    expect(referenceProblems(without).map(({ where }) => where)).toEqual(
      expect.arrayContaining(
        usedBy(items, person).filter((id) => !id.startsWith('personStory'))
      )
    )
  })

  test('renames an entry wherever it is named by its words', () => {
    const tag = items.find(
      (item) => item.kind === 'tag' && usedBy(items, item).length
    )
    const changed = renamedWith(items, tag, 'A made-up new name')
    expect(changed.map(({ kind, key }) => `${kind}/${key}`).sort()).toEqual(
      usedBy(items, tag).sort()
    )
    expect(JSON.stringify(changed)).toContain('A made-up new name')
  })
})
