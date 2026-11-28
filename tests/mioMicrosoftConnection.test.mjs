import assert from 'node:assert/strict'
import test from 'node:test'
import { microsoftAuthResponseHash, microsoftClient, microsoftRedirectResult } from '../src/mioMicrosoftConnection.js'

test('captures a Microsoft response before Mio changes the route hash', () => {
  assert.equal(microsoftAuthResponseHash('#code=abc&state=xyz'), '#code=abc&state=xyz')
  assert.equal(microsoftAuthResponseHash('#error=consent_required&state=xyz'), '#error=consent_required&state=xyz')
  assert.equal(microsoftAuthResponseHash('#billing'), undefined)
})

test('concurrent redirect restoration and token reads share one initialized client and redirect result', async () => {
  let creates = 0
  let redirects = 0
  const account = { username: 'user@example.com' }
  const app = {
    async handleRedirectPromise() {
      redirects++
      await Promise.resolve()
      return { account, accessToken: 'test-token' }
    },
    getAllAccounts: () => [account]
  }
  const config = { clientId: 'test-client', authority: 'tenant', redirectUri: 'https://example.com' }
  const create = async () => { creates++; return app }
  const results = await Promise.all([
    microsoftRedirectResult(config, create),
    microsoftRedirectResult(config, create),
    microsoftClient(config, create)
  ])
  assert.equal(creates, 1)
  assert.equal(redirects, 1)
  assert.equal(results[0].result.account, account)
  assert.equal(results[1].client, results[2])
})

test('a changed Microsoft configuration creates a new client', async () => {
  const make = () => ({ handleRedirectPromise: async () => null })
  const first = await microsoftClient({clientId:'one'}, make)
  const second = await microsoftClient({clientId:'two'}, make)
  assert.notEqual(first, second)
})
