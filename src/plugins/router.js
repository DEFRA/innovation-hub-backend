import { health } from '#/routes/health.js'
import { content } from '#/routes/content.js'
import { people } from '#/routes/people.js'
import { sessions } from '#/routes/sessions.js'

export const router = {
  plugin: {
    name: 'router',
    register: (server, _options) => {
      server.route([health, ...content, ...people, ...sessions])
    }
  }
}
