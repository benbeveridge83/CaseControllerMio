// Tyler Stage auth handler tests. Synthetic identity + mock http only; no live
// Tyler endpoint or client data. Validates the admin gate, the read-only calls,
// and the redaction contract.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createTylerStageAuthHandler } from '../lib/efiling/tylerStageAuthHandler.js'
import { makeSyntheticIdentity } from './helpers/syntheticIdentity.js'

const identity = makeSyntheticIdentity()

const AUTH_XML = `<AuthenticateUserResponse>
  <ErrorCode>0</ErrorCode><ErrorText>No error</ErrorText>
  <PasswordHash>secret-hash-guid</PasswordHash>
  <UserID>user-123</UserID><Email>ben@beveridgelawfirm.com</Email>
  <FirstName>Ben</FirstName><LastName>Beveridge</LastName>
</AuthenticateUserResponse>`

const ACCOUNT_LIST_XML = `<PaymentAccountListResponse xmlns="urn:tyler:efm:services:schema:PaymentAccountListResponse">
  <PaymentAccount PaymentAccountID="acct-cc" PaymentAccountTypeCode="CC"><AccountName>Firm Credit Card</AccountName><CardType>VISA</CardType><CardLast4>1234</CardLast4><Active>true</Active></PaymentAccount>
  <PaymentAccount PaymentAccountID="acct-dd" PaymentAccountTypeCode="DD"><AccountName>Draw Down</AccountName><Active>true</Active></PaymentAccount>
</PaymentAccountListResponse>`

const ACCOUNT_TYPE_XML = `<PaymentAccountTypeListResponse xmlns="urn:tyler:efm:services:schema:PaymentAccountTypeListResponse">
  <PaymentAccountType><CodeId>-135</CodeId><Code>CC</Code><Description>Credit Card</Description></PaymentAccountType>
</PaymentAccountTypeListResponse>`

function env(overrides = {}) {
  return {
    TYLER_EFM_STAGE_SIGNING_CERT: identity.certificatePem,
    TYLER_EFM_STAGE_SIGNING_PRIVATE_KEY: identity.privateKeyPem,
    TYLER_EFM_STAGE_USER_EMAIL: 'ben@beveridgelawfirm.com',
    TYLER_STAGE_ADMIN_EMAILS: 'ben@beveridgelawfirm.com',
    TYLER_STAGE_ADMIN_ORIGINS: 'https://case-controller-mio.vercel.app',
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_ANON_KEY: 'anon-key',
    ...overrides,
  }
}

// Mock http: routes the Supabase session check and the two Tyler SOAP endpoints.
function mockHttp(overrides = {}) {
  return async (url, options = {}) => {
    if (String(url).includes('/auth/v1/user')) {
      if (overrides.verify !== undefined) return overrides.verify
      return { ok: true, json: async () => ({ id: 'user-123', email: overrides.email || 'ben@beveridgelawfirm.com' }) }
    }
    const action = String(options?.headers?.SOAPAction || '')
    if (action.includes('AuthenticateUser')) return { ok: true, status: 200, headers: { get: () => 'text/xml' }, text: async () => AUTH_XML }
    if (action.includes('GetPaymentAccountList')) return { ok: true, status: 200, headers: { get: () => 'text/xml' }, text: async () => ACCOUNT_LIST_XML }
    if (action.includes('GetPaymentAccountTypeList')) return { ok: true, status: 200, headers: { get: () => 'text/xml' }, text: async () => ACCOUNT_TYPE_XML }
    return { ok: false, status: 404, text: async () => '' }
  }
}

function makeReq({ method = 'POST', token = 'tok-1', password = 'stage-secret', origin = '' } = {}) {
  return {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(origin ? { origin } : {}) },
    body: { password },
  }
}

function makeRes() {
  const res = { _status: 0, _body: null }
  res.status = (code) => { res._status = code; return res }
  res.json = (body) => { res._body = body; return res }
  return res
}

async function run(body = {}) {
  const http = body.http || mockHttp()
  const handler = createTylerStageAuthHandler({ http, env: body.env || env(), rateLimiter: body.rateLimiter })
  const res = makeRes()
  await handler(makeReq(body.req || {}), res)
  return { res, http }
}

test('admin-only route returns accounts and types with no secrets leaked', async () => {
  const { res } = await run({ req: { password: 'stage-secret' } })
  assert.equal(res._status, 200)
  assert.equal(res._body.ok, true)
  assert.equal(res._body.authenticatedAs, 'ben@beveridgelawfirm.com')
  assert.equal(res._body.accounts.length, 2)
  assert.equal(res._body.accounts[0].id, 'acct-cc')
  assert.equal(res._body.accounts[0].last4, '1234')
  assert.equal(res._body.types.length, 1)
  // No secret may ever leave the handler.
  const serialized = JSON.stringify(res._body)
  assert.ok(!serialized.includes('secret-hash-guid'))
  assert.ok(!serialized.includes('stage-secret'))
  assert.ok(!serialized.includes('12345678')) // no full card number beyond last4
})

test('refuses non-admin (non-firm) verified emails', async () => {
  const { res } = await run({ http: mockHttp({ email: 'outsider@example.com' }), req: { password: 'x' } })
  assert.equal(res._status, 403)
  assert.match(res._body.error, /Administrator/)
})

test('requires a session token', async () => {
  const { res } = await run({ req: { token: '' } })
  assert.equal(res._status, 401)
})

test('requires a password', async () => {
  const { res } = await run({ req: { password: '' } })
  assert.equal(res._status, 400)
})

test('fails closed when signing secrets are not configured', async () => {
  const { res } = await run({ env: env({ TYLER_EFM_STAGE_SIGNING_PRIVATE_KEY: '' }) })
  assert.equal(res._status, 503)
})

test('reports a presence-only diagnostic on 503 without leaking secrets', async () => {
  const { res } = await run({ env: env({ TYLER_EFM_STAGE_SIGNING_PRIVATE_KEY: '', TYLER_EFM_STAGE_USER_EMAIL: '' }) })
  assert.equal(res._status, 503)
  const d = res._body.diagnostic
  assert.ok(d)
  // The private key env var IS present in the object but empty.
  assert.equal(d.key.envVarPresent, true)
  assert.equal(d.key.length, 0)
  assert.equal(d.key.hasHeader, false)
  // The cert is fully configured.
  assert.equal(d.cert.hasHeader, true)
  assert.equal(d.cert.hasFooter, true)
  assert.ok(d.cert.length > 0)
  // Email is empty.
  assert.equal(d.email.length, 0)
  // No secret content in the serialized body.
  const serialized = JSON.stringify(res._body)
  assert.ok(!serialized.includes('BEGIN PRIVATE KEY'))
  assert.ok(!serialized.includes('BEGIN CERTIFICATE'))
})

test('diagnostic reports a missing env var as not present', async () => {
  const e = env()
  delete e.TYLER_EFM_STAGE_SIGNING_CERT
  const { res } = await run({ env: e })
  assert.equal(res._status, 503)
  assert.equal(res._body.diagnostic.cert.envVarPresent, false)
  assert.equal(res._body.diagnostic.cert.length, 0)
})

test('unauthenticated callers cannot access the diagnostic', async () => {
  const { res } = await run({ env: env({ TYLER_EFM_STAGE_SIGNING_PRIVATE_KEY: '' }), req: { token: '' } })
  assert.equal(res._status, 401)
  assert.equal(res._body.diagnostic, undefined)
})

test('non-administrator callers cannot access the diagnostic', async () => {
  const { res } = await run({ env: env({ TYLER_EFM_STAGE_SIGNING_PRIVATE_KEY: '' }), http: mockHttp({ email: 'outsider@example.com' }) })
  assert.equal(res._status, 403)
  assert.equal(res._body.diagnostic, undefined)
})

test('rejects non-POST methods', async () => {
  const { res } = await run({ req: { method: 'GET' } })
  assert.equal(res._status, 405)
})

test('fails closed when the administrator allowlist is not configured', async () => {
  const { res } = await run({ env: env({ TYLER_STAGE_ADMIN_EMAILS: '' }) })
  assert.equal(res._status, 503)
  assert.match(res._body.error, /allowlist/)
})

test('rejects a disallowed Origin header', async () => {
  const { res } = await run({ req: { origin: 'https://evil.example.com' } })
  assert.equal(res._status, 403)
  assert.match(res._body.error, /origin/i)
})

test('rate limits repeated attempts per user', async () => {
  const limiter = { allow: () => ({ allowed: false, retryAfterMs: 60000 }) }
  const { res } = await run({ rateLimiter: limiter })
  assert.equal(res._status, 429)
})

test('Origin validation runs before the config diagnostic', async () => {
  const { res } = await run({ env: env({ TYLER_EFM_STAGE_SIGNING_PRIVATE_KEY: '' }), req: { origin: 'https://evil.example.com' } })
  assert.equal(res._status, 403) // CSRF, not the 503 diagnostic
  assert.equal(res._body.diagnostic, undefined)
})

test('rate limiting runs before the config diagnostic', async () => {
  const limiter = { allow: () => ({ allowed: false, retryAfterMs: 60000 }) }
  const { res } = await run({ env: env({ TYLER_EFM_STAGE_SIGNING_PRIVATE_KEY: '' }), rateLimiter: limiter })
  assert.equal(res._status, 429) // rate limit, not the 503 diagnostic
  assert.equal(res._body.diagnostic, undefined)
})


test('configuration check verifies a matching pair without calling Tyler', async () => {
  const verify = mockHttp()
  const calls = []
  const http = async (url, options) => {
    calls.push(url)
    return verify(url, options)
  }
  const handler = createTylerStageAuthHandler({ http, env: env() })
  const res = makeRes()
  await handler({ ...makeReq(), body: { checkOnly: true } }, res)
  assert.deepEqual(calls, ['https://example.supabase.co/auth/v1/user'])
  assert.equal(res._status, 200)
  assert.deepEqual(res._body, { ok: true, configured: true })
})

test('configuration check rejects malformed or mismatched keys without echoing inputs', async () => {
  for (const [overrides, expected] of [
    [{ TYLER_EFM_STAGE_SIGNING_CERT: 'BEGIN CERTIFICATE example' }, /certificate could not be parsed/],
    [{ TYLER_EFM_STAGE_SIGNING_PRIVATE_KEY: 'PRIVATE KEY example' }, /private key could not be parsed/],
    [{ TYLER_EFM_STAGE_SIGNING_PRIVATE_KEY: makeSyntheticIdentity().privateKeyPem }, /do not match/],
  ]) {
    const handler = createTylerStageAuthHandler({ http: mockHttp(), env: env(overrides) })
    const res = makeRes()
    await handler({ ...makeReq(), body: { checkOnly: true } }, res)
    assert.equal(res._status, 503)
    assert.match(res._body.error, expected)
    assert.doesNotMatch(JSON.stringify(res._body), /BEGIN|PRIVATE KEY|example/)
  }
})
