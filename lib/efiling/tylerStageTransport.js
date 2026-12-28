// Config-driven Tyler Stage SOAP transport (SERVER ONLY).
//
// This is the missing "last mile" between a reviewed filing and the real Tyler
// Stage endpoint: it injects a WS-Security Timestamp, signs the SOAP with the
// server-held X.509 key, POSTs it, then cryptographically verifies and parses
// Tyler's signed response. Every endpoint/credential is config-driven and
// fail-closed — nothing is transmitted when the endpoint or keys are missing,
// and a response is never trusted unless its signature verifies against the
// pinned Tyler certificate.
import { DOMParser, XMLSerializer } from '@xmldom/xmldom'
import { signTylerSoapEnvelope, verifyTylerSoapEnvelope } from './tylerXmlDsig.js'
import { parseTylerReviewFilingResponse } from './tylerReviewFilingResponse.js'
import { signWcfSoap } from './tylerWcfSecurity.js'
import { encodeMtom, decodeMtom } from './tylerMtom.js'

const SOAP = 'http://schemas.xmlsoap.org/soap/envelope/'
const WSSE = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd'
const WSU = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd'

function elementChildren(node, ns, localName) {
  return Array.from(node?.childNodes || []).filter(
    (n) => n.nodeType === 1 && n.namespaceURI === ns && n.localName === localName,
  )
}

/**
 * Inject a WS-Security Timestamp (and a Body wsu:Id if absent) into an unsigned
 * SOAP 1.1 envelope, so it can be signed by signTylerSoapEnvelope.
 */
export function addWsSecurityTimestamp(xml, { created, expires, timestampId = 'Timestamp-1', bodyId = 'Body-1' } = {}) {
  if (typeof xml !== 'string' || !xml.trim()) throw new Error('A SOAP request is required.')
  const doc = new DOMParser({
    onError(level, message) { if (level !== 'warning') throw new Error('Malformed SOAP: ' + message) },
  }).parseFromString(xml, 'application/xml')
  const root = doc.documentElement
  if (!root || root.namespaceURI !== SOAP || root.localName !== 'Envelope') throw new Error('SOAP 1.1 envelope required.')
  const body = elementChildren(root, SOAP, 'Body')[0]
  if (!body) throw new Error('SOAP Body is required.')
  if (!body.getAttributeNS(WSU, 'Id')) body.setAttributeNS(WSU, 'wsu:Id', bodyId)
  let header = elementChildren(root, SOAP, 'Header')[0]
  if (!header) {
    header = doc.createElementNS(SOAP, 'soap:Header')
    root.insertBefore(header, body)
  }
  const security = doc.createElementNS(WSSE, 'wsse:Security')
  const timestamp = doc.createElementNS(WSU, 'wsu:Timestamp')
  timestamp.setAttributeNS(WSU, 'wsu:Id', timestampId)
  const createdEl = doc.createElementNS(WSU, 'wsu:Created')
  createdEl.textContent = created || new Date().toISOString()
  const expiresEl = doc.createElementNS(WSU, 'wsu:Expires')
  expiresEl.textContent = expires || new Date(Date.now() + 5 * 60000).toISOString()
  timestamp.appendChild(createdEl)
  timestamp.appendChild(expiresEl)
  security.appendChild(timestamp)
  header.appendChild(security)
  return new XMLSerializer().serializeToString(doc)
}

export function createTylerStageTransport({
  http = fetch,
  endpoint = '',
  signingCertificatePem = '',
  signingPrivateKeyPem = '',
  trustedResponseCertificatePem = '',
  approvedCertificateSha256 = undefined,
  approvedCertificateSha256Allowlist = undefined,
  environment = 'stage',
  now = () => Date.now(),
} = {}) {
  function assertConfigured() {
    if (!endpoint) throw new Error('Tyler Stage endpoint is not configured.')
    if (!signingCertificatePem || !signingPrivateKeyPem) throw new Error('Tyler signing certificate and private key are not configured.')
    if (!trustedResponseCertificatePem) throw new Error('Tyler response signing certificate is not configured.')
    if (!['stage', 'production'].includes(environment)) throw new Error('A valid Tyler environment is required.')
  }

  // Sign the request, POST it, and return the cryptographically verified response
  // XML. Throws on any security or transport failure; never returns unsigned data.
  async function postSignedSoap({ unsignedXml, soapAction } = {}) {
    assertConfigured()
    if (typeof unsignedXml !== 'string' || !unsignedXml.trim()) throw new Error('An unsigned SOAP request is required.')
    const timestamped = addWsSecurityTimestamp(unsignedXml)
    const signed = signTylerSoapEnvelope({
      xml: timestamped,
      privateKeyPem: signingPrivateKeyPem,
      certificatePem: signingCertificatePem,
    })
    const response = await http(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: String(soapAction || '') },
      body: signed.xml,
    })
    if (!response || typeof response.text !== 'function') throw new Error('Tyler Stage HTTP client returned an unusable response.')
    if (response.ok === false || (response.status && response.status >= 400)) {
      throw new Error('Tyler Stage transport failed with HTTP ' + (response.status || 'unknown'))
    }
    const responseXml = await response.text()
    // Never return an unauthenticated response: verify Tyler's signature first.
    verifyTylerSoapEnvelope({
      xml: responseXml,
      trustedCertificatePem: trustedResponseCertificatePem,
      approvedCertificateSha256,
      approvedCertificateSha256Allowlist,
      environment,
      now: now(),
    })
    return responseXml
  }

  async function sendSignedSoap({ unsignedXml, soapAction } = {}) {
    const responseXml = await postSignedSoap({ unsignedXml, soapAction })
    const parsed = parseTylerReviewFilingResponse(responseXml)
    return Object.freeze({
      envelopeId: parsed.envelopeId,
      filingIds: parsed.filingIds,
      caseId: parsed.caseId,
      messageId: parsed.messageId,
      signatureVerified: true,
      sourceVerified: true,
      environment,
    })
  }

  // Sign (WCF Basic256 endorsing token), MTOM-encode, POST, and return the raw
  // response XML. The live BasicHttpBinding protects responses with TLS only and
  // does not sign the response body, so no XMLDSIG verification is performed here
  // (unlike postSignedSoap, which targets the ECF5 signed-response contract).
  async function postWcfSoap({ bodyXml, soapAction, userNameHeader } = {}) {
    if (!endpoint) throw new Error('Tyler Stage endpoint is not configured.')
    if (!signingCertificatePem || !signingPrivateKeyPem) throw new Error('Tyler signing certificate and private key are not configured.')
    if (!['stage', 'production'].includes(environment)) throw new Error('A valid Tyler environment is required.')
    if (typeof bodyXml !== 'string' || !bodyXml.trim()) throw new Error('A SOAP body is required.')
    const signed = signWcfSoap({ bodyXml, certificatePem: signingCertificatePem, privateKeyPem: signingPrivateKeyPem, userNameHeader })
    const mtom = encodeMtom(signed)
    const response = await http(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': mtom.contentType, SOAPAction: String(soapAction || '') },
      body: mtom.body,
    })
    if (!response || typeof response.text !== 'function') throw new Error('Tyler Stage HTTP client returned an unusable response.')
    if (response.ok === false || (response.status && response.status >= 400)) {
      // Do not read or echo the response body: an upstream fault may echo the
      // UserNameHeader (password hash) or other secrets. Surface only the
      // non-sensitive HTTP status, and classify it for the handler allowlist.
      const err = new Error('Tyler Stage transport failed with HTTP ' + (response.status || 'unknown'))
      err.category = 'transport'
      throw err
    }
    const responseText = await response.text()
    const contentType = typeof response.headers?.get === 'function'
      ? response.headers.get('content-type')
      : (response.contentType || response.headers?.['content-type'] || '')
    return decodeMtom(contentType, responseText)
  }

  return Object.freeze({ postSignedSoap, sendSignedSoap, postWcfSoap })
}
