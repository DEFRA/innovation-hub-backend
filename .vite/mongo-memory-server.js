import { afterAll, beforeAll } from 'vitest'
import { setup, teardown } from 'vitest-mongodb'

// A real MongoDB for tests, the same version as the local stack (compose.yml).
// Tests connect to globalThis.__MONGO_URI__.
beforeAll(async () => {
  await setup({ serverOptions: { binary: { version: '7.0.28' } } })
})

afterAll(async () => {
  await teardown()
})
