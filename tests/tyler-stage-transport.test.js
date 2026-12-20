// Tyler Stage SOAP transport regression tests. All certificates are ephemeral,
// self-signed synthetic identities; no Tyler endpoint or client data is used.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createTylerStageTransport, addWsSecurityTimestamp } from '../lib/efiling/tylerStageTransport.js'
import { signTylerSoapEnvelope } from '../lib/efiling/tylerXmlDsig.js'
import { makeSyntheticIdentity } from './helpers/syntheticIdentity.js'

const identity = makeSyntheticIdentity()
const SOAP = 'http://schemas.xmlsoap.org/soap/envelope/'
const WSSE = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd'
const WSU = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd'

function unsignedReviewFilingRequest() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<soap:Envelope xmlns:soap="${SOAP}"><soap:Body><w:ReviewFilingRequest xmlns:w="https://docs.oasis-open.org/legalxml-courtfiling/ns/v5.0/wrappers"><f:FilingMessage xmlns:f="https://docs.oasis-open.org/legalxml-courtfiling/ns/v5.0/filing"/><p:PaymentMessage xmlns:p="https://docs.oasis-open.org/legalxml-courtfiling/ns/v5.0/payment"/></w:ReviewFilingRequest></soap:Body></soap:Envelope>`
}

function unsignedReviewFilingResponse() {
  const created = new Date().toISOString()
  const expires = new Date(Date.now() + 5 * 60000).toISOString()
  return `<?xml version="1.0" encoding="UTF-8"?>
<s:Envelope xmlns:s="${SOAP}" xmlns:wsu="${WSU}" xmlns:wsse="${WSSE}">
<s:Header><wsse:Security><wsu:Timestamp wsu:Id="Timestamp-1"><wsu:Created>${created}</wsu:Created><wsu:Expires>${expires}</wsu:Expires></wsu:Timestamp></wsse:Security></s:Header>
<s:Body wsu:Id="Body-1"><w:ReviewFilingResponse xmlns:w="https://docs.oasis-open.org/legalxml-courtfiling/ns/v5.0/wrappers" xmlns:cbrn="http://release.niem.gov/niem/domains/cbrn/4.1/" xmlns:ecf="https://docs.oasis-open.org/legalxml-courtfiling/ns/v5.0/ecf" xmlns:nc="http://release.niem.gov/niem/niem-core/4.0/"><cbrn:MessageStatus><cbrn:MessageStatusCode>Success</cbrn:MessageStatusCode><ecf:MessageStatusAugmentation><nc:DocumentIdentification><nc:IdentificationID>ENV-123</nc:IdentificationID><nc:IdentificationCategoryDescriptionText>envelopeID</nc:IdentificationCategoryDescriptionText></nc:DocumentIdentification><nc:DocumentIdentification><nc:IdentificationID>FIL-1</nc:IdentificationID><nc:IdentificationCategoryDescriptionText>filingID</nc:IdentificationCategoryDescriptionText></nc:DocumentIdentification></ecf:MessageStatusAugmentation></cbrn:MessageStatus></w:ReviewFilingResponse></s:Body></s:Envelope>`
}

function transport(options = {}) {
  return createTylerStageTransport({
    endpoint: 'https://stage.example.test/efm',
    signingCertificatePem: identity.certificatePem,
    signingPrivateKeyPem: identity.privateKeyPem,
    trustedResponseCertificatePem: identity.certificatePem,
    environment: 'stage',
    ...options,
  })
}

test('transport fails closed when the endpoint or credentials are missing', async () => {
  await assert.rejects(() => createTylerStageTransport({}).sendSignedSoap({ unsignedXml: '<x/>' }), /endpoint/)
  await assert.rejects(() => createTylerStageTransport({ endpoint: 'https://x' }).sendSignedSoap({ unsignedXml: '<x/>' }), /signing certificate/)
})

test('addWsSecurityTimestamp injects a WS-Security Timestamp and Body id', () => {
  const out = addWsSecurityTimestamp(unsignedReviewFilingRequest())
  assert.match(out, /wsse:Security/)
  assert.match(out, /wsu:Timestamp/)
  assert.match(out, /wsu:Id="Body-1"/)
})

test('sendSignedSoap signs the request, posts it, then verifies and parses the response', async () => {
  const signedResponse = signTylerSoapEnvelope({ xml: unsignedReviewFilingResponse(), privateKeyPem: identity.privateKeyPem, certificatePem: identity.certificatePem }).xml
  const calls = []
  const http = async (url, options) => {
    calls.push({ url, options })
    return { ok: true, status: 200, text: async () => signedResponse }
  }
  const t = transport({ http })
  const result = await t.sendSignedSoap({ unsignedXml: unsignedReviewFilingRequest(), soapAction: 'urn:ReviewFiling' })
  assert.equal(result.envelopeId, 'ENV-123')
  assert.deepEqual(result.filingIds, ['FIL-1'])
  assert.equal(result.signatureVerified, true)
  assert.equal(result.sourceVerified, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://stage.example.test/efm')
  assert.equal(calls[0].options.headers.SOAPAction, 'urn:ReviewFiling')
  assert.match(calls[0].options.body, /wsse:Security/)
})

test('sendSignedSoap rejects a response whose signature does not verify', async () => {
  const other = makeSyntheticIdentity()
  const signedByOther = signTylerSoapEnvelope({ xml: unsignedReviewFilingResponse(), privateKeyPem: other.privateKeyPem, certificatePem: other.certificatePem }).xml
  const http = async () => ({ ok: true, status: 200, text: async () => signedByOther })
  await assert.rejects(() => transport({ http }).sendSignedSoap({ unsignedXml: unsignedReviewFilingRequest() }), /signature verification failed/)
})

test('sendSignedSoap rejects a non-2xx HTTP response', async () => {
  const http = async () => ({ ok: false, status: 503, text: async () => '' })
  await assert.rejects(() => transport({ http }).sendSignedSoap({ unsignedXml: unsignedReviewFilingRequest() }), /HTTP 503/)
})
