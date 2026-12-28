// Tyler Stage auth handler redaction + empty-account regression tests. Synthetic
// identity + mock http only — no live Tyler endpoint, no client data, no secrets.
//
// Encodes the SAFE contract for every client-facing response, including 502
// fault responses: the Stage password, the AuthenticateUser PasswordHash, and any
// account token must never appear in the body.
//
// Tests marked "EXPECTED TO FAIL (BLOCKER)" document a redaction gap and stay red
// until the source is fixed; see the review notes.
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
</PaymentAccountListResponse>`

const ACCOUNT_TYPE_XML = `<PaymentAccountTypeListResponse xmlns="urn:tyler:efm:services:schema:PaymentAccountTypeListResponse">
  <PaymentAccountType><CodeId>-135</CodeId><Code>CC</Code><Description>Credit Card</Description></PaymentAccountType>
</PaymentAccountTypeListResponse>`

const EMPTY_LIST_XML = '<PaymentAccountListResponse xmlns="urn:tyler:efm:services:schema:PaymentAccountListResponse"></PaymentAccountListResponse>'
const EMPTY_TYPE_XML = '<PaymentAccountTypeListResponse xmlns="urn:tyler:efm:services:schema:PaymentAccountTypeListResponse"></PaymentAccountTypeListResponse>'

// A Tyler application fault returned with HTTP 200 (non-zero ErrorCode).
const AUTH_FAULT_XML = '<AuthenticateUserResponse><ErrorCode>1</ErrorCode><ErrorText>Invalid password</ErrorText></AuthenticateUserResponse>'

// A fault whose ErrorText echoes the PasswordHash — must never reach the client.
const AUTH_FAULT_WITH_HASH_XML = '<AuthenticateUserResponse><ErrorCode>1</ErrorCode><ErrorText>Rejected secret-hash-guid</ErrorText></AuthenticateUserResponse>'

// A simulated HTTP-level SOAP fault whose body echoes the PasswordHash — the one
// value that must never reach the client.
const HTTP_FAULT_BODY = '<s:Fault xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><faultstring>Rejected credential secret-hash-guid</faultstring></s:Fault>'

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

const VERIFY_OK = { ok: true, json: async () => ({ id: 'user-123', email: 'ben@beveridgelawfirm.com' }) }

function soapHttp({ authXml = AUTH_XML, listXml = ACCOUNT_LIST_XML, typeXml = ACCOUNT_TYPE_XML } = {}) {
  return async (url, options = {}) => {
    if (String(url).includes('/auth/v1/user')) return VERIFY_OK
    const action = String(options?.headers?.SOAPAction || '')
    if (action.includes('AuthenticateUser')) return { ok: true, status: 200, headers: { get: () => 'text/xml' }, text: async () => authXml }
    if (action.includes('GetPaymentAccountList')) return { ok: true, status: 200, headers: { get: () => 'text/xml' }, text: async () => listXml }
    if (action.includes('GetPaymentAccountTypeList')) return { ok: true, status: 200, headers: { get: () => 'text/xml' }, text: async () => typeXml }
    return { ok: false, status: 404, text: async () => '' }
  }
}

function makeReq({ token = 'tok-1', password = 'stage-secret', origin = '' } = {}) {
  return {
    method: 'POST',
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

async function run(http, overrides = {}) {
  const handler = createTylerStageAuthHandler({ http, env: env(overrides.env || {}) })
  const res = makeRes()
  await handler(makeReq(overrides.req || {}), res)
  return res
}

test('success response redacts password, password hash, and full card number', async () => {
  const res = await run(soapHttp())
  assert.equal(res._status, 200)
  assert.equal(res._body.ok, true)
  assert.equal(res._body.authenticatedAs, 'ben@beveridgelawfirm.com')
  assert.equal(res._body.accounts.length, 1)
  assert.equal(res._body.accounts[0].last4, '1234')
  const serialized = JSON.stringify(res._body)
  assert.ok(!serialized.includes('secret-hash-guid'))
  assert.ok(!serialized.includes('stage-secret'))
  assert.ok(!serialized.includes('1234567812345678')) // no full card number beyond last4
})

test('HTTP transport fault response redacts the PasswordHash echo', async () => {
  // EXPECTED TO FAIL (BLOCKER): today the 502 error forwards the raw fault body,
  // including "secret-hash-guid".
  const faultHttp = async (url) => {
    if (String(url).includes('/auth/v1/user')) return VERIFY_OK
    return { ok: false, status: 500, text: async () => HTTP_FAULT_BODY }
  }
  const res = await run(faultHttp)
  assert.equal(res._status, 502)
  assert.ok(!String(res._body.error || '').includes('secret-hash-guid'))
})

test('Tyler authentication failure returns a fixed message, never the raw ErrorText', async () => {
  const authFaultHttp = async (url) => {
    if (String(url).includes('/auth/v1/user')) return VERIFY_OK
    return { ok: true, status: 200, headers: { get: () => 'text/xml' }, text: async () => AUTH_FAULT_XML }
  }
  const res = await run(authFaultHttp)
  assert.equal(res._status, 502)
  assert.equal(res._body.error, 'Tyler Stage authentication failed.')
  assert.ok(!JSON.stringify(res._body).includes('Invalid password'))
  assert.ok(!JSON.stringify(res._body).includes('stage-secret'))
  assert.ok(!JSON.stringify(res._body).includes('secret-hash-guid'))
})

test('authentication fault with a hash-bearing ErrorText does not leak the hash', async () => {
  const authFaultHttp = async (url) => {
    if (String(url).includes('/auth/v1/user')) return VERIFY_OK
    return { ok: true, status: 200, headers: { get: () => 'text/xml' }, text: async () => AUTH_FAULT_WITH_HASH_XML }
  }
  const res = await run(authFaultHttp)
  assert.equal(res._status, 502)
  assert.ok(!JSON.stringify(res._body).includes('secret-hash-guid'))
  assert.ok(!JSON.stringify(res._body).includes('Rejected'))
})

test('an unexpected upstream error carrying an invented secret is not forwarded', async () => {
  const throwingHttp = async (url) => {
    if (String(url).includes('/auth/v1/user')) return VERIFY_OK
    throw new Error('boom invented-secret-123')
  }
  const res = await run(throwingHttp)
  assert.equal(res._status, 502)
  assert.equal(res._body.error, 'Tyler Stage request failed.')
  assert.ok(!JSON.stringify(res._body).includes('invented-secret-123'))
})

test('valid empty accounts return 200 with empty lists, not an error', async () => {
  const res = await run(soapHttp({ listXml: EMPTY_LIST_XML, typeXml: EMPTY_TYPE_XML }))
  assert.equal(res._status, 200)
  assert.equal(res._body.ok, true)
  assert.equal(res._body.authenticatedAs, 'ben@beveridgelawfirm.com')
  assert.ok(Array.isArray(res._body.accounts))
  assert.equal(res._body.accounts.length, 0)
  assert.ok(Array.isArray(res._body.types))
  assert.equal(res._body.types.length, 0)
})
