// Synthetic tests for the read-only Tyler filing-history endpoint. No network, no
// dependencies — runs with `node --test` (the handler is dependency-injected).
import test from 'node:test'
import assert from 'node:assert/strict'
import { createTylerHistoryHandler } from '../lib/efiling/tylerHistoryApi.js'

function makeRes() {
  const res = { _status: 0, _body: null }
  res.status = (c) => { res._status = c; return res }
  res.json = (b) => { res._body = b; return res }
  return res
}
function makeReq({ method = 'POST', token = 'tok-1', origin = 'https://case-controller-mio.vercel.app', body = {} } = {}) {
  return { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(origin ? { origin } : {}) }, body }
}
function makeEnv(overrides = {}) {
  return {
    TYLER_PRODUCTION_HISTORY_ENABLED: 'true',
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_ANON_KEY: 'anon-key',
    TYLER_PRODUCTION_ADMIN_EMAILS: 'ben@beveridgelawfirm.com',
    TYLER_PRODUCTION_ADMIN_ORIGINS: 'https://case-controller-mio.vercel.app',
    ...overrides,
  }
}
const verifyOk = { ok: true, json: async () => ({ id: 'user-123', email: 'ben@beveridgelawfirm.com' }) }
const allowOk = { allow: () => ({ allowed: true, retryAfterMs: 0 }) }
const retrieveOk = async () => ({ source: 'tyler', syncedAt: '2026-01-01T00:00:00Z', filings: [] })

async function run(overrides = {}) {
  const http = overrides.http || (async () => verifyOk)
  const handler = createTylerHistoryHandler({
    http,
    env: overrides.env || makeEnv(),
    rateLimiter: overrides.rateLimiter === null ? undefined : (overrides.rateLimiter || allowOk),
    retrieve: overrides.retrieve === null ? undefined : (overrides.retrieve || retrieveOk),
  })
  const res = makeRes()
  await handler(makeReq(overrides.req || {}), res)
  return res
}

test('rejects non-POST methods', async () => {
  const res = await run({ req: { method: 'GET' } })
  assert.equal(res._status, 405)
})

test('fails closed (503) while production history is disabled', async () => {
  const res = await run({ env: makeEnv({ TYLER_PRODUCTION_HISTORY_ENABLED: 'false' }) })
  assert.equal(res._status, 503)
})

test('fails closed (403) when the Origin header is missing', async () => {
  const res = await run({ req: { origin: '' } })
  assert.equal(res._status, 403)
})

test('fails closed (403) for an unauthorized Origin', async () => {
  const res = await run({ req: { origin: 'https://evil.example.com' } })
  assert.equal(res._status, 403)
})

test('returns 401 without a session token', async () => {
  const res = await run({ req: { token: '' } })
  assert.equal(res._status, 401)
})

test('returns 403 for an authenticated non-administrator', async () => {
  const res = await run({ http: async () => ({ ok: true, json: async () => ({ id: 'u-2', email: 'outsider@example.com' }) }) })
  assert.equal(res._status, 403)
})

test('returns 429 when rate limited', async () => {
  const res = await run({ rateLimiter: { allow: () => ({ allowed: false, retryAfterMs: 60000 }) } })
  assert.equal(res._status, 429)
})

test('fails closed (503) when no rate limiter is configured', async () => {
  const res = await run({ rateLimiter: null })
  assert.equal(res._status, 503)
})

test('returns 200 with a whitelisted response shape on success', async () => {
  const res = await run({ retrieve: async () => ({ source: 'tyler', syncedAt: '2026-01-01T00:00:00Z', filings: [{ filingId: 'f1' }] }) })
  assert.equal(res._status, 200)
  assert.equal(res._body.ok, true)
  assert.equal(res._body.source, 'tyler')
  assert.equal(res._body.filings.length, 1)
})

test('does not spread unexpected result fields into the response', async () => {
  const res = await run({ retrieve: async () => ({ source: 'tyler', filings: [], secretToken: 'leak-me', internal: { x: 1 } }) })
  assert.equal(res._status, 200)
  assert.equal('secretToken' in res._body, false)
  assert.equal('internal' in res._body, false)
})

test('rejects an unknown request-body field (400)', async () => {
  const res = await run({ req: { body: { filingId: 'f1' } } })
  assert.equal(res._status, 400)
})

test('rejects a malformed date (400)', async () => {
  const res = await run({ req: { body: { startDate: 'not-a-date' } } })
  assert.equal(res._status, 400)
})

test('maps an upstream Tyler fault to a fixed, sanitized message', async () => {
  const err = new Error('Tyler returned an error.')
  err.category = 'tyler_error'
  const res = await run({ retrieve: async () => { throw err } })
  assert.equal(res._status, 502)
  assert.equal(res._body.error, 'Tyler returned an error.')
})

test('maps an unexpected exception to a generic message with no leak', async () => {
  const res = await run({ retrieve: async () => { throw new Error('boom invented-secret-123') } })
  assert.equal(res._status, 502)
  assert.equal(res._body.error, 'Tyler request failed.')
  assert.ok(!JSON.stringify(res._body).includes('invented-secret-123'))
})

test('caps the number of filings returned (response-size limit)', async () => {
  const many = Array.from({ length: 150 }, (_, i) => ({ filingId: `f${i}` }))
  const res = await run({ retrieve: async () => ({ source: 'tyler', filings: many }) })
  assert.equal(res._status, 200)
  assert.equal(res._body.filings.length, 100)
})
