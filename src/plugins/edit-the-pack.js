import { pack } from '#/routes/pack.js'
import { createPackIndexes } from '#/services/pack-entries.js'
import { createPackFileIndexes } from '#/services/pack-files.js'

/**
 * Editing the rest of the pack (spec 006), behind one setting, EDIT_THE_PACK_ENABLED. Off, its
 * routes do not exist, so editing cannot be switched on and imports carry on as before.
 */
export const editThePack = {
  plugin: {
    name: 'edit-the-pack',
    dependencies: 'mongodb',
    register(server, { enabled }) {
      if (!enabled) {
        return
      }

      server.route(pack)

      server.ext('onPreStart', async () => {
        await createPackIndexes(server.db)
        await createPackFileIndexes(server.db)
      })
    }
  }
}
