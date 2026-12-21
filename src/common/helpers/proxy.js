import http from 'node:http'
import https from 'node:https'
import Wreck from '@hapi/wreck'

/**
 * Sends Wreck requests through Node's global agents, which use the proxy CDP configures
 * (NODE_USE_ENV_PROXY). Fetch needs nothing; Wreck creates its own agents otherwise.
 * @hapi/jwt fetches signing keys with Wreck.
 * See CDP docs: how-to/proxy.md, "Enabling Proxy in Different Clients".
 */
export function useGlobalAgentsForWreck() {
  Wreck.agents.http = http.globalAgent
  Wreck.agents.https = https.globalAgent
}
