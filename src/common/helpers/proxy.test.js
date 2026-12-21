import http from 'node:http'
import https from 'node:https'
import Wreck from '@hapi/wreck'

import { useGlobalAgentsForWreck } from './proxy.js'

describe('#useGlobalAgentsForWreck', () => {
  test('points Wreck at Node global agents', () => {
    useGlobalAgentsForWreck()

    expect(Wreck.agents.http).toBe(http.globalAgent)
    expect(Wreck.agents.https).toBe(https.globalAgent)
  })
})
