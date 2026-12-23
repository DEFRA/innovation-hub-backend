import { health } from '#/routes/health.js'
import { content } from '#/routes/content.js'
import { contentImports } from '#/routes/content-imports.js'
import { people } from '#/routes/people.js'
import { organisations } from '#/routes/organisations.js'
import { playcards } from '#/routes/playcards.js'
import { sessions } from '#/routes/sessions.js'

export const router = {
  plugin: {
    name: 'router',
    register: (server, _options) => {
      server.route([
        health,
        ...content,
        ...contentImports,
        ...people,
        ...organisations,
        ...playcards,
        ...sessions
      ])
    }
  }
}
