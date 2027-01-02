import { filters } from '#/routes/filters.js'
import { ideas } from '#/routes/ideas.js'
import { playcardValues } from '#/routes/playcard-values.js'
import { createFilterIndexes, startFilters } from '#/services/filters.js'

/**
 * "Find an idea" (spec 005), behind one setting, FIND_AN_IDEA_ENABLED. Off, its routes do not
 * exist. On, the lists and the cards' values are started from the pack as the service starts, if
 * they have not been. A failure is logged and tried again at the next start, so the service
 * still starts.
 */
export const findAnIdea = {
  plugin: {
    name: 'find-an-idea',
    dependencies: 'mongodb',
    register(server, { enabled }) {
      if (!enabled) {
        return
      }

      server.route([...ideas, ...filters, ...playcardValues])

      server.ext('onPreStart', async () => {
        await createFilterIndexes(server.db)
        try {
          await startFilters(server.db, {
            locker: server.locker,
            logger: server.logger
          })
        } catch (error) {
          server.logger.error(error, 'The filter lists were not started')
        }
      })
    }
  }
}
