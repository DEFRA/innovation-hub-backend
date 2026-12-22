import { findBlockedFiles } from './check-no-content.js'

describe('findBlockedFiles', () => {
  test('blocks images other than SVG, video, audio and documents', () => {
    const paths = [
      'src/client/images/photo.png',
      'media/clip.MP4',
      'docs/brief.pdf',
      'notes/plan.docx',
      'sound/intro.mp3'
    ]
    expect(findBlockedFiles(paths)).toEqual(paths)
  })

  test('blocks archives, such as content packages', () => {
    const paths = [
      'dist/content-package.zip',
      'backup/media.tar',
      'backup/media.tar.gz',
      'backup/media.tgz',
      'downloads/pack.7z',
      'downloads/pack.RAR'
    ]
    expect(findBlockedFiles(paths)).toEqual(paths)
  })

  test('blocks .env files at any depth', () => {
    expect(
      findBlockedFiles(['.env', 'compose/.env.local', 'config/.env.production'])
    ).toEqual(['.env', 'compose/.env.local', 'config/.env.production'])
  })

  test('allows code, SVG, fonts and config', () => {
    const paths = [
      'src/index.js',
      'src/client/images/illustration.svg',
      'src/client/fonts/inter.woff2',
      'compose/aws.env',
      '.envrc.example',
      'package.json',
      'README.md',
      'Dockerfile'
    ]
    expect(findBlockedFiles(paths)).toEqual([])
  })
})
