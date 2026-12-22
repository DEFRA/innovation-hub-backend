// Fails the build if the repo holds files that could carry content not approved for
// publication: images other than SVG, video, audio, documents, archives such as content
// packages, or .env files.
// This repo is public, so anything committed here is published.
//
//   npm run check:content
import { execFileSync } from 'node:child_process'
import { basename } from 'node:path'
import { fileURLToPath } from 'node:url'

const blockedExtensions = new Set([
  // images (SVG is allowed for the services' own icons and made-up fixtures; the pack's
  // artwork is content and is never committed here)
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'avif',
  'bmp',
  'tif',
  'tiff',
  'ico',
  'heic',
  // video and audio
  'mp4',
  'm4v',
  'mov',
  'webm',
  'avi',
  'mkv',
  'mp3',
  'wav',
  'm4a',
  'ogg',
  'flac',
  // documents
  'pdf',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'odt',
  'ods',
  'odp',
  'key',
  'numbers',
  'pages',
  // archives, such as content packages
  'zip',
  'tar',
  'gz',
  'tgz',
  '7z',
  'rar'
])

export function findBlockedFiles(paths) {
  return paths.filter((path) => {
    const name = basename(path).toLowerCase()
    if (name === '.env' || name.startsWith('.env.')) return true
    const extension = name.includes('.') ? name.split('.').pop() : ''
    return blockedExtensions.has(extension)
  })
}

function trackedFiles() {
  return execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
    .split('\0')
    .filter(Boolean)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const blocked = findBlockedFiles(trackedFiles())
  if (blocked.length > 0) {
    console.error(
      'These files may hold content and must not be in this public repo:'
    )
    for (const path of blocked) console.error(`  ${path}`)
    process.exit(1)
  }
  console.log('No content files found.')
}
