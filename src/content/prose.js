import { isDeepStrictEqual } from 'node:util'
import { Lexer } from 'marked'

import { blocks as blocksSchema } from './blocks.js'

/**
 * Prose as people write it, in the Hub's Markdown subset, and as the content model holds it, as
 * blocks (see blocks.js). The form takes Markdown and the backend keeps blocks, so it converts
 * both ways: Markdown to blocks when a section is saved, and blocks to Markdown when a card is
 * opened.
 *
 * The subset: headings (## to ####), paragraphs, lists and quotes, with emphasis, strong, code
 * and links; and four markers, each a line of its own:
 *
 *   [[break]]                    a visual pause
 *   [[flow]]                     directly above a list: draw the list as steps
 *   [[video: media/<path>.mp4]]  a video from the content, with a poster and captions after bars
 *   [[diagram: <name>]]          a diagram the site draws itself
 *
 * Anything else (HTML, images, code blocks, tables, rules, hard line breaks) is refused, each
 * problem in plain words. GitHub's extensions are off, so a bare address stays text, as it does
 * on today's site.
 */

const markerPattern = /^\[\[([a-z]+)(?::\s*(.+?))?\]\]$/

/**
 * Returns `{ blocks, problems }`: the prose as blocks, and what is wrong with it in plain words.
 * Prose with any problem must not be kept. Blank prose gives no blocks and no problem: whether
 * it may be blank is for the field to say.
 *
 * Videos and diagrams are placed by editors, so the form may keep them but not add or change
 * them: `keep` is the field's blocks as they were, and a video or diagram must be one of those.
 * Prose the backend has already accepted, such as a card's saved fields, is `trusted`: its videos
 * and diagrams were checked when it was saved.
 */
export function markdownToBlocks(
  markdown,
  { keep = [], trusted = false } = {}
) {
  const problems = []
  const tokens = new Lexer({ gfm: false }).lex(markdown ?? '')
  const blocks = toBlocks(tokens, problems, { top: true, keep, trusted })

  if (problems.length === 0 && blocks.length > 0) {
    const { error } = blocksSchema.validate(blocks)
    if (error) {
      problems.push(...plainProblems(error))
    }
  }

  return { blocks, problems: [...new Set(problems)] }
}

function toBlocks(
  tokens,
  problems,
  { top = false, keep = [], trusted = false } = {}
) {
  const blocks = []
  let flowNext = false

  for (const token of tokens) {
    if (token.type === 'space') {
      continue
    }

    if (flowNext && token.type !== 'list') {
      problems.push('Put [[flow]] on the line directly above a list')
    }

    switch (token.type) {
      case 'heading':
        if (token.depth < 2 || token.depth > 4) {
          problems.push(
            `Start a heading with ##, ### or ####, not ${'#'.repeat(token.depth)}`
          )
        }
        blocks.push({
          type: 'heading',
          level: token.depth,
          content: inline(token.tokens, problems)
        })
        break

      case 'paragraph':
      case 'text': {
        const marker = token.text.trim().match(markerPattern)
        if (marker && top) {
          const block = markerBlock(marker, problems, { keep, trusted })
          if (block === 'flow') {
            flowNext = true
            continue
          }
          if (block) {
            blocks.push(block)
          }
        } else {
          if (marker) {
            problems.push(
              `Put ${token.text.trim()} on a line of its own, not in a list or quote`
            )
          }
          blocks.push({
            type: 'paragraph',
            content: inline(token.tokens ?? [token], problems)
          })
        }
        break
      }

      case 'list':
        blocks.push({
          type: 'list',
          ordered: token.ordered,
          ...(flowNext && { style: 'flow' }),
          items: token.items.map((item) => toBlocks(item.tokens, problems))
        })
        break

      case 'blockquote': {
        const inner = toBlocks(token.tokens, problems)
        if (inner.some(({ type }) => type !== 'paragraph')) {
          problems.push('A quote can hold only paragraphs')
        }
        blocks.push({
          type: 'quote',
          blocks: inner.filter(({ type }) => type === 'paragraph')
        })
        break
      }

      default:
        problems.push(notAllowed(token))
    }

    flowNext = false
  }

  if (flowNext) {
    problems.push('Put [[flow]] on the line directly above a list')
  }
  return blocks
}

function markerBlock([line, name, argument], problems, { keep, trusted }) {
  switch (name) {
    case 'break':
      if (argument) {
        problems.push('Write [[break]] with nothing after it')
      }
      return { type: 'break' }
    case 'flow':
      if (argument) {
        problems.push('Write [[flow]] with nothing after it')
      }
      return 'flow'
    case 'video':
    case 'diagram': {
      const block =
        name === 'video'
          ? videoBlock(argument ?? '')
          : { type: 'diagram', name: argument }
      if (!trusted && !keep.some((kept) => isDeepStrictEqual(kept, block))) {
        problems.push(
          `${line} cannot be added or changed here: an editor places videos and diagrams. Remove it, or put back the one that was there`
        )
        return null
      }
      return block
    }
    default:
      problems.push(
        `${line} is not something the Hub can show. Remove it, or use [[break]] or [[flow]]`
      )
      return null
  }
}

// [[video: media/<path>.mp4 | poster: media/<path>.jpg | captions: media/<path>.vtt]]
function videoBlock(argument) {
  const [media, ...named] = argument.split('|').map((part) => part.trim())
  const block = { type: 'video', media }
  for (const part of named) {
    const [, name, path] = part.match(/^([a-z]+):\s*(.*)$/) ?? []
    block[name ?? part] = path ?? ''
  }
  return block
}

/** Inline tokens to runs of text, each with its marks, merging neighbours with the same marks. */
function inline(tokens, problems, marks = {}) {
  const runs = []

  for (const token of tokens ?? []) {
    switch (token.type) {
      case 'text':
        if (token.tokens) {
          runs.push(...inline(token.tokens, problems, marks))
        } else {
          runs.push({ text: token.text, ...marks })
        }
        break
      case 'escape':
        runs.push({ text: token.text, ...marks })
        break
      case 'strong':
        runs.push(...inline(token.tokens, problems, { ...marks, strong: true }))
        break
      case 'em':
        runs.push(
          ...inline(token.tokens, problems, { ...marks, emphasis: true })
        )
        break
      case 'codespan':
        runs.push({ text: token.text, ...marks, code: true })
        break
      case 'link': {
        if (marks.link) {
          problems.push('A link cannot hold another link')
          break
        }
        const content = inline(token.tokens, problems, { link: true }).map(
          ({ link, ...run }) => run
        )
        runs.push({ link: token.href, content })
        break
      }
      default:
        problems.push(notAllowed(token))
    }
  }

  return merge(runs)
}

function merge(runs) {
  const merged = []
  for (const run of runs) {
    const last = merged.at(-1)
    if (last && !('link' in last) && !('link' in run) && sameMarks(last, run)) {
      last.text += run.text
    } else {
      merged.push(run.link ? run : { ...run })
    }
  }
  return merged.filter((run) => run.link || run.text !== '')
}

const marks = ['strong', 'emphasis', 'code']

const sameMarks = (a, b) =>
  marks.every((mark) => Boolean(a[mark]) === Boolean(b[mark]))

function notAllowed(token) {
  const names = {
    html: 'Web page code (HTML)',
    code: 'A block of code, or a line that starts with four spaces or a tab,',
    table: 'A table',
    hr: 'A line across the page',
    image: 'A picture',
    br: 'A line break inside a paragraph (two spaces or a backslash at the end of a line)',
    def: 'A link written as a footnote',
    del: 'Struck-through text',
    lheading: 'A heading underlined with = or -'
  }
  const what = names[token.type] ?? `This kind of text (${token.type})`
  return `${what} cannot be used here`
}

// What the schema refuses, said for authors: the converter has already caught most of it
function plainProblems(error) {
  return error.details.map(({ type, context, message }) => {
    if (type === 'string.markup') {
      return 'Text cannot hold web page code (HTML), such as <b>'
    }
    if (context?.key === 'link' || type === 'alternatives.match') {
      return 'Each link must go to a page on the Hub (starting /), an https:// address or a mailto: address'
    }
    return `The text cannot be kept as it is: ${message}`
  })
}

/**
 * Writes blocks as the Hub's Markdown, for people to change in the form. Writing the result back
 * with markdownToBlocks gives the same blocks. Only what would otherwise change the meaning is
 * escaped, so the text reads as people wrote it.
 */
export function blocksToMarkdown(blocks) {
  return writeBlocks(blocks ?? [], { top: true })
}

function writeBlocks(blocks, { top = false } = {}) {
  const parts = []
  let lastList

  for (const block of blocks) {
    switch (block.type) {
      case 'heading':
        parts.push(`${'#'.repeat(block.level)} ${writeRuns(block.content)}`)
        break
      case 'paragraph':
        parts.push(writeRuns(block.content))
        break
      case 'list': {
        // Two lists in a row stay two lists only if their markers differ
        const alternate = lastList?.ordered === block.ordered && !lastList.alt
        const list = writeList(block, alternate)
        parts.push(block.style === 'flow' && top ? `[[flow]]\n\n${list}` : list)
        lastList = { ordered: block.ordered, alt: alternate }
        continue
      }
      case 'quote':
        parts.push(
          block.blocks
            .map((paragraph) => prefixLines(writeRuns(paragraph.content), '> '))
            .join('\n>\n')
        )
        break
      case 'break':
        parts.push('[[break]]')
        break
      case 'video':
        parts.push(
          `[[video: ${[
            block.media,
            ...['poster', 'captions']
              .filter((name) => block[name])
              .map((name) => `${name}: ${block[name]}`)
          ].join(' | ')}]]`
        )
        break
      case 'diagram':
        parts.push(`[[diagram: ${block.name}]]`)
        break
      default:
        throw new Error(`A ${block.type} block cannot be written as Markdown`)
    }
    lastList = undefined
  }

  return parts.join('\n\n')
}

function writeList(block, alternate) {
  const tight = block.items.every(
    (item) => item.length === 1 && item[0].type === 'paragraph'
  )
  const items = block.items.map((item, index) => {
    const marker = block.ordered
      ? `${index + 1}${alternate ? ')' : '.'} `
      : `${alternate ? '*' : '-'} `
    const body = writeBlocks(item)
    const indent = ' '.repeat(marker.length)
    return (
      marker + body.replaceAll('\n', `\n${indent}`).replace(/\n +\n/g, '\n\n')
    )
  })
  return items.join(tight ? '\n' : '\n\n')
}

function prefixLines(text, prefix) {
  return text
    .split('\n')
    .map((line) => prefix + line)
    .join('\n')
}

function writeRuns(runs) {
  return runs
    .map((run) =>
      run.link
        ? `[${writeRuns(run.content)}](${writeHref(run.link)})`
        : writeRun(run)
    )
    .join('')
    .split('\n')
    .map(escapeLineStart)
    .join('\n')
}

function writeHref(href) {
  return /[\s()<>]/.test(href) ? `<${href}>` : href
}

function writeRun(run) {
  if (run.code) {
    const fence = run.text.includes('`') ? '``' : '`'
    const pad =
      fence === '``' || /^`|`$/.test(run.text) || /^ .* $/.test(run.text)
        ? ' '
        : ''
    return wrap(run, `${fence}${pad}${run.text}${pad}${fence}`)
  }
  return wrap(run, escapeText(run.text))
}

// Marks go inside any spaces at the run's edges, or they would not be read as marks
function wrap(run, text) {
  const delimiter = (run.strong ? '**' : '') + (run.emphasis ? '*' : '')
  if (!delimiter) {
    return text
  }
  const [, before, middle, after] = text.match(/^(\s*)([\s\S]*?)(\s*)$/)
  return `${before}${delimiter}${middle}${[...delimiter].reverse().join('')}${after}`
}

// Characters that would otherwise start markup within a line
function escapeText(text) {
  return text
    .replace(/\\(?=[!-/:-@[-`{-~])/g, '\\\\')
    .replace(/[*`[\]<]/g, '\\$&')
    .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, '\\_')
}

// What would start a heading, list, quote or code at the start of a line
function escapeLineStart(line) {
  return line
    .replace(/^(\s*)>/, '$1\\>')
    .replace(/^(\s*)(#{1,6}|[+-])(?=\s|$)/, '$1\\$2')
    .replace(/^(\s*)(\d{1,9})([.)])(?=\s|$)/, '$1$2\\$3')
    .replace(/^(\s*)(=+|-+)\s*$/, '$1\\$2')
}
