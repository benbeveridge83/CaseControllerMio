// Synthetic tests for the production retrieval wiring: AuthenticateUser -> GetFilingList.
// No network, no dependencies — runs with `node --test` (clients are injected mocks).
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildProductionRetrieve, createDefaultTylerHistoryHandler } from '../lib/efiling/tylerHistoryApi.js'

function env(overrides = {}) {
  return { TYLER_PRODUCTION_USER_EMAIL: 'service@firm.example', TYLER_PRODUCTION_PASSWORD: 'pw', ...overrides }
}

test('production retrieve authenticates then lists filings with the password hash', async () => {
  let listedCriteria = null
  let listedHeader = null
  const userClient = { authenticateUser: async (email, password) => ({ passwordHash: 'HASH-1', email }) }
  const retrieval = {
    getFilingList: async (criteria, header) => { listedCriteria = criteria; listedHeader = header; return [{ filingId: 'f1', caseNumber: 'CV-1' }] },
  }
  const retrieve = buildProductionRetrieve(env(), { userClient, retrieval })
  const result = await retrieve({ startDate: '2026-01-01' })
  assert.equal(listedHeader.userName, 'service@firm.example')
  assert.equal(listedHeader.password, 'HASH-1')
  assert.equal(listedCriteria.startDate, '2026-01-01')
  assert.equal(result.source, 'tyler')
  assert.equal(result.filings.length, 1)
})

test('production retrieve fails closed without full configuration', async () => {
  const retrieve = buildProductionRetrieve(env({ TYLER_PRODUCTION_PASSWORD: '' }), {
    userClient: { authenticateUser: async () => ({ passwordHash: 'H' }) },
    retrieval: { getFilingList: async () => [] },
  })
  await assert.rejects(() => retrieve({}), (err) => err.category === 'authentication')
})

test('production retrieve exercises only read-only operations', async () => {
  const userClient = { authenticateUser: async () => ({ passwordHash: 'H' }) }
  const retrieval = { getFilingList: async () => [] }
  assert.equal('submitFiling' in retrieval, false)
  assert.equal('getPaymentAccounts' in retrieval, false)
  assert.equal('getFeesCalculation' in retrieval, false)
  const result = await buildProductionRetrieve(env(), { userClient, retrieval })({})
  assert.equal(result.filings.length, 0)
})

test('the default path reuses one rate limiter across repeated requests', async () => {
  let tokens = 2
  const limiter = { allow: () => (tokens-- > 0 ? { allowed: true, retryAfterMs: 0 } : { allowed: false, retryAfterMs: 60000 }) }
  const userClient = { authenticateUser: async () => ({ passwordHash: 'HASH' }) }
  const retrieval = { getFilingList: async () => [] }
  const e = {
    TYLER_PRODUCTION_HISTORY_ENABLED: 'true',
    TYLER_PRODUCTION_USER_EMAIL: 'service@firm.example',
    TYLER_PRODUCTION_PASSWORD: 'pw',
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_ANON_KEY: 'anon-key',
    TYLER_PRODUCTION_ADMIN_EMAILS: 'admin@firm.example',
    TYLER_PRODUCTION_ADMIN_ORIGINS: 'https://case-controller-mio.vercel.app',
  }
  const http = async () => ({ ok: true, json: async () => ({ id: 'u-1', email: 'admin@firm.example' }) })
  const handler = createDefaultTylerHistoryHandler(e, { limiter, clientFactory: () => ({ userClient, retrieval }), http })
  const makeReq = () => ({ method: 'POST', headers: { authorization: 'Bearer tok', origin: 'https://case-controller-mio.vercel.app' }, body: {} })
  const makeRes = () => { const r = { _status: 0, _body: null }; r.status = (c) => { r._status = c; return r }; r.json = (b) => { r._body = b; return r }; return r }

  const r1 = makeRes(); await handler(makeReq(), r1)
  const r2 = makeRes(); await handler(makeReq(), r2)
  const r3 = makeRes(); await handler(makeReq(), r3)

  assert.equal(r1._status, 200)
  assert.equal(r2._status, 200)
  assert.equal(r3._status, 429) // limiter state persisted -> third request rate-limited
})

test('disabled or unauthorized requests never initialize production clients', async () => {
  let factoryCalls = 0
  const clientFactory = () => { factoryCalls++; return { userClient: { authenticateUser: async () => ({ passwordHash: 'H' }) }, retrieval: { getFilingList: async () => [] } } }
  const baseEnv = {
    TYLER_PRODUCTION_HISTORY_ENABLED: 'true',
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_ANON_KEY: 'anon-key',
    TYLER_PRODUCTION_ADMIN_EMAILS: 'admin@firm.example',
    TYLER_PRODUCTION_ADMIN_ORIGINS: 'https://case-controller-mio.vercel.app',
    TYLER_PRODUCTION_USER_EMAIL: 'service@firm.example',
    TYLER_PRODUCTION_PASSWORD: 'pw',
  }
  const verifyOk = async () => ({ ok: true, json: async () => ({ id: 'u-1', email: 'admin@firm.example' }) })
  const allowOk = { allow: () => ({ allowed: true, retryAfterMs: 0 }) }
  const makeReq = (over = {}) => ({ method: 'POST', headers: { authorization: over.token === '' ? '' : 'Bearer tok', origin: over.origin === undefined ? 'https://case-controller-mio.vercel.app' : over.origin }, body: {} })
  const makeRes = () => { const r = { _status: 0, _body: null }; r.status = (c) => { r._status = c; return r }; r.json = (b) => { r._body = b; return r }; return r }

  const cases = [
    { label: 'disabled', env: { ...baseEnv, TYLER_PRODUCTION_HISTORY_ENABLED: 'false' }, status: 503 },
    { label: 'unauthenticated', req: { token: '' }, status: 401 },
    { label: 'non-admin', http: async () => ({ ok: true, json: async () => ({ id: 'u-2', email: 'outsider@example.com' }) }), status: 403 },
    { label: 'invalid-origin', req: { origin: 'https://evil.example.com' }, status: 403 },
    { label: 'rate-limited', rateLimiter: { allow: () => ({ allowed: false, retryAfterMs: 60000 }) }, status: 429 },
  ]

  for (const c of cases) {
    factoryCalls = 0
    const handler = createDefaultTylerHistoryHandler(c.env || baseEnv, { limiter: c.rateLimiter || allowOk, clientFactory, http: c.http || verifyOk })
    const r = makeRes()
    await handler(makeReq(c.req || {}), r)
    assert.equal(r._status, c.status, `${c.label} status`)
    assert.equal(factoryCalls, 0, `${c.label} must not initialize production clients`)
  }
})
