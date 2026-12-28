// WCF Basic256 transport + AuthenticateUser/payment clients tests. Synthetic
// identities only; no Tyler endpoint or client data is used.
import test from 'node:test'
import assert from 'node:assert/strict'
import { signWcfSoap } from '../lib/efiling/tylerWcfSecurity.js'
import { encodeMtom, decodeMtom } from '../lib/efiling/tylerMtom.js'
import { createTylerFirmServiceClient } from '../lib/efiling/tylerFirmServiceClient.js'
import { createTylerUserServiceClient, parseAuthenticateUserResponse } from '../lib/efiling/tylerUserServiceClient.js'
import { makeSyntheticIdentity } from './helpers/syntheticIdentity.js'

const identity = makeSyntheticIdentity()

const AUTH_RESPONSE = `<AuthenticateResponse xmlns="urn:tyler:efm:services:schema:AuthenticateResponse"><Error><ErrorCode>0</ErrorCode><ErrorText>No error</ErrorText></Error><UserID>u-1</UserID><Email>ben@example.com</Email><FirstName>Ben</FirstName><LastName>B</LastName><PasswordHash>PWHASH-GUID-1</PasswordHash><ExpirationDateTime>2026-12-12T00:00:00Z</ExpirationDateTime></AuthenticateResponse>`

const ACCOUNT_LIST = `<PaymentAccountListResponse xmlns="urn:tyler:efm:services:schema:PaymentAccountListResponse"><PaymentAccount PaymentAccountID="acct-1" PaymentAccountTypeCode="CC"><AccountName>Test</AccountName><CardLast4>1234</CardLast4><Active>true</Active></PaymentAccount></PaymentAccountListResponse>`

function clientWith(http) {
  return createTylerFirmServiceClient({
    http, endpoint: 'https://stage.example.test/efm/EFMFirmService.svc',
    signingCertificatePem: identity.certificatePem,
    signingPrivateKeyPem: identity.privateKeyPem,
    environment: 'stage',
  })
}

test('signWcfSoap uses Basic256: BinarySecurityToken, rsa-sha1, sha1, SecurityTokenReference', () => {
  const xml = signWcfSoap({ bodyXml: '<x:GetFirm xmlns:x="urn:tyler:efm:services"/>', certificatePem: identity.certificatePem, privateKeyPem: identity.privateKeyPem })
  assert.match(xml, /BinarySecurityToken/)
  assert.match(xml, /rsa-sha1/)
  assert.match(xml, /sha1/)
  assert.match(xml, /SecurityTokenReference/)
  assert.match(xml, /<u:Timestamp/)
  assert.doesNotMatch(xml, /X509Certificate/) // endorsing token, not embedded X509Data
})

test('signWcfSoap includes the UserNameHeader for authenticated operations', () => {
  const xml = signWcfSoap({ bodyXml: '<x:GetFirm xmlns:x="urn:tyler:efm:services"/>', certificatePem: identity.certificatePem, privateKeyPem: identity.privateKeyPem, userNameHeader: { userName: 'ben@example.com', password: 'PWHASH' } })
  assert.match(xml, /UserNameHeader/)
  assert.match(xml, /ben@example\.com/)
})

test('MTOM round-trips the SOAP envelope', () => {
  const soap = '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><x/></s:Body></s:Envelope>'
  const mtom = encodeMtom(soap)
  assert.match(mtom.contentType, /multipart\/related/)
  assert.equal(decodeMtom(mtom.contentType, mtom.body), soap)
  assert.equal(decodeMtom('text/xml; charset=utf-8', soap), soap) // plain passthrough
})

test('getPaymentAccountList sends MTOM + UserNameHeader and parses the response', async () => {
  const calls = []
  const http = async (url, options) => {
    calls.push({ url, options })
    return { ok: true, status: 200, headers: { get: () => 'text/xml; charset=utf-8' }, text: async () => ACCOUNT_LIST }
  }
  const accounts = await clientWith(http).getPaymentAccountList({ userName: 'ben@example.com', password: 'PWHASH' })
  assert.equal(accounts.length, 1)
  assert.equal(accounts[0].paymentAccountId, 'acct-1')
  assert.match(calls[0].options.headers['Content-Type'], /multipart\/related/)
  assert.match(calls[0].options.body, /UserNameHeader/)
  assert.match(calls[0].options.body, /PWHASH/)
  assert.equal(calls[0].options.headers.SOAPAction, 'urn:tyler:efm:services/IEfmFirmService/GetPaymentAccountList')
})

test('authenticateUser parses the PasswordHash and sanitizes errors', () => {
  const ok = parseAuthenticateUserResponse(AUTH_RESPONSE)
  assert.equal(ok.passwordHash, 'PWHASH-GUID-1')
  assert.equal(ok.email, 'ben@example.com')
  const fail = `<AuthenticateResponse><Error><ErrorCode>5</ErrorCode><ErrorText>bad password</ErrorText></Error></AuthenticateResponse>`
  let caught = null
  try { parseAuthenticateUserResponse(fail) } catch (err) { caught = err }
  assert.ok(caught)
  assert.equal(caught.message, 'Tyler Stage authentication failed.')
  assert.equal(caught.category, 'authentication')
  assert.ok(!String(caught.message).includes('bad password'))
})

test('parseAuthenticateUserResponse rejects malformed XML', () => {
  assert.throws(() => parseAuthenticateUserResponse('<AuthenticateResponse>'), /invalid xml/i)
})

test('parseAuthenticateUserResponse rejects DOCTYPE/ENTITY declarations', () => {
  const xxe = '<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><AuthenticateResponse>&xxe;</AuthenticateResponse>'
  assert.throws(() => parseAuthenticateUserResponse(xxe), /invalid authenticateuser response/i)
})

test('parseAuthenticateUserResponse rejects oversized responses', () => {
  const big = '<AuthenticateResponse>' + 'x'.repeat(8 * 1024 * 1024 + 1) + '</AuthenticateResponse>'
  assert.throws(() => parseAuthenticateUserResponse(big), /invalid authenticateuser response/i)
})

test('authenticateUser posts a WCF-signed request and returns the hash', async () => {
  const calls = []
  const http = async (url, options) => {
    calls.push({ url, options })
    return { ok: true, status: 200, headers: { get: () => 'text/xml' }, text: async () => AUTH_RESPONSE }
  }
  const client = createTylerUserServiceClient({
    http, endpoint: 'https://stage.example.test/efm/EFMUserService.svc',
    signingCertificatePem: identity.certificatePem,
    signingPrivateKeyPem: identity.privateKeyPem,
    environment: 'stage',
  })
  const result = await client.authenticateUser('ben@example.com', 'hunter2')
  assert.equal(result.passwordHash, 'PWHASH-GUID-1')
  assert.match(calls[0].options.body, /AuthenticateRequest/)
  assert.match(calls[0].options.body, /ben@example\.com/)
  assert.equal(calls[0].options.headers.SOAPAction, 'urn:tyler:efm:services/IEfmUserService/AuthenticateUser')
})
