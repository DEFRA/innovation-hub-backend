import { readFileSync } from 'node:fs'

const config = JSON.parse(
  readFileSync(new URL('./config.json', import.meta.url), 'utf8')
)
const [entra] = config.tokenCallbacks
const claimsFor = (username) =>
  entra.requestMappings.find(({ match }) =>
    new RegExp(`^${match}$`).test(username)
  ).claims

describe('local sign-in stub users', () => {
  test('issues tokens for the entra issuer', () => {
    expect(config.tokenCallbacks).toHaveLength(1)
    expect(entra.issuerId).toBe('entra')
  })

  test('reader has only the reader role', () => {
    expect(claimsFor('reader').roles).toEqual(['Innovation.Reader'])
  })

  test('admin has the reader and admin roles', () => {
    expect(claimsFor('admin').roles).toEqual([
      'Innovation.Reader',
      'Innovation.Admin'
    ])
  })

  test('any other username has no roles', () => {
    expect(claimsFor('someone-else').roles).toBeUndefined()
  })

  test('every token has the client ID as its audience, as Entra gives', () => {
    for (const username of ['reader', 'admin', 'someone-else']) {
      // The stub's own placeholder, which it fills with the requesting client's ID
      // eslint-disable-next-line no-template-curly-in-string
      expect(claimsFor(username).aud).toBe('${clientId}')
    }
  })

  test('every user has an object ID, name and made-up email', () => {
    for (const username of ['reader', 'admin', 'someone-else']) {
      const claims = claimsFor(username)
      expect(claims.oid).toMatch(/^[0-9a-f-]{36}$/)
      expect(claims.name).toBeTruthy()
      expect(claims.email).toMatch(/@example\.com$/)
    }
  })
})
