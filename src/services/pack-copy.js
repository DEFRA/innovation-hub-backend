import { createHash } from 'node:crypto'
import yazl from 'yazl'

import { mediaPathsIn } from '#/content/package.js'
import { findActiveContentVersion } from '#/services/content-versions.js'
import { activePack } from '#/services/pack-entries.js'

/**
 * A full copy of the pack readers see, as a content package: every item and every file (spec 006
 * research R8). It loads, by an import, only where editing was never switched on.
 */
export async function packCopy(db, { mediaStore, now = new Date() }) {
  const items = await activePack(db)
  const active = await findActiveContentVersion(db)
  const media = await db
    .collection('mediaFiles')
    .find({
      versionId: active.id,
      // Not the files a version still holds that nothing shows any more
      path: {
        $in: [...new Set(items.flatMap(({ data }) => mediaPathsIn(data)))]
      }
    })
    .sort({ path: 1 })
    .toArray()

  const itemsFile = Buffer.from(JSON.stringify({ items }, null, 2))
  const manifest = {
    formatVersion: 1,
    contentHash: createHash('sha256').update(itemsFile).digest('hex'),
    createdAt: new Date(active.contentDate ?? now).toISOString()
  }

  const zip = new yazl.ZipFile()
  // The reader sees the download break off, rather than a short copy that looks whole
  zip.on('error', (error) => zip.outputStream.destroy(error))
  zip.addBuffer(Buffer.from(JSON.stringify(manifest, null, 2)), 'package.json')
  zip.addBuffer(itemsFile, 'items.json')
  for (const { path, key } of media) {
    // Already compressed types gain nothing from it
    zip.addReadStreamLazy(
      path,
      { compress: /\.(svg|vtt|md|html)$/.test(path) },
      (give) =>
        mediaStore.readMediaFile(key).then(
          (stream) => give(null, stream),
          (error) => give(error)
        )
    )
  }
  zip.end()

  return {
    stream: zip.outputStream,
    fileName: `innovation-hub-copy-${now.toISOString().slice(0, 10)}.zip`,
    counts: { items: items.length, media: media.length }
  }
}
