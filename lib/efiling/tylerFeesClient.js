// Tyler ECF5 FilingReviewMDE GetFeesCalculation SOAP client (SERVER ONLY).
// Requests an estimated fee calculation for a filing (no filing or charge) and
// parses the fee breakdown + total from Tyler's signed response.
import { DOMParser } from '@xmldom/xmldom'
import { createTylerStageTransport } from './tylerStageTransport.js'

const NC = 'http://release.niem.gov/niem/niem-core/4.0/'
const ECF = 'https://docs.oasis-open.org/legalxml-courtfiling/ns/v5.0/ecf'
const J = 'http://release.niem.gov/niem/domains/jxdm/6.1/'
const FEES_REQ = 'https://docs.oasis-open.org/legalxml-courtfiling/ns/v5.0/feesrequest'
const WRAPPERS = 'https://docs.oasis-open.org/legalxml-courtfiling/ns/v5.0/wrappers'
export const GET_FEES_CALCULATION_ACTION =
  'https://docs.oasis-open.org/legalxml-courtfiling/ns/v5.0WSDL/FilingReviewMDE/GetFeesCalculation'

function byLocalName(node, localName) {
  return Array.from(node?.childNodes || []).find((n) => n.nodeType === 1 && n.localName === localName) || null
}
function text(node) { return String(node?.textContent || '').trim() }
function parseXml(xml) {
  if (typeof xml !== 'string' || !xml.trim() || Buffer.byteLength(xml, 'utf8') > 8 * 1024 * 1024 || /<!DOCTYPE|<!ENTITY/i.test(xml))
    throw new Error('Invalid Tyler fee response payload.')
  const doc = new DOMParser({ onError(level, msg) { if (level !== 'warning') throw new Error('Invalid XML: ' + msg) } }).parseFromString(xml, 'application/xml')
  if (!doc?.documentElement || doc.documentElement.localName === 'parsererror') throw new Error('Invalid XML.')
  return doc
}

function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c])) }

/**
 * Wrap a pre-built FilingMessage into a GetFeesCalculationRequestMessage +
 * SOAP envelope. The FilingMessage is produced by the existing subsequent-civil
 * mapper and must already contain the filing code, case party, and court.
 */
export function buildGetFeesCalculationSoap({ messageId, sendingMdeLocationId, courtId, filingMessageXml } = {}) {
  if (typeof filingMessageXml !== 'string' || !filingMessageXml.trim()) throw new Error('A FilingMessage is required for a fee calculation.')
  if (!messageId || !courtId) throw new Error('Message ID and court identifier are required for a fee calculation.')
  const now = new Date().toISOString()
  return `<?xml version="1.0" encoding="UTF-8"?>
<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">
<soap:Body><w:GetFeesCalculationRequest xmlns:w="${WRAPPERS}">
<fees:GetFeesCalculationRequestMessage xmlns:fees="${FEES_REQ}" xmlns:nc="${NC}" xmlns:ecf="${ECF}" xmlns:j="${J}">
<nc:DocumentIdentification><nc:IdentificationID>${esc(messageId)}</nc:IdentificationID><nc:IdentificationCategoryDescriptionText>messageID</nc:IdentificationCategoryDescriptionText><nc:IdentificationSourceText>FilingAssembly</nc:IdentificationSourceText></nc:DocumentIdentification>
<ecf:SendingMDELocationID><nc:IdentificationID>${esc(sendingMdeLocationId || '')}</nc:IdentificationID></ecf:SendingMDELocationID>
<ecf:ServiceInteractionProfileCode>urn:oasis:names:tc:legalxml-courtfiling:schema:xsd:WebServicesMessaging-5.0</ecf:ServiceInteractionProfileCode>
<j:CaseCourt><nc:OrganizationIdentification><nc:IdentificationID>${esc(courtId)}</nc:IdentificationID></nc:OrganizationIdentification></j:CaseCourt>
<nc:DocumentPostDate><nc:DateTime>${now}</nc:DateTime></nc:DocumentPostDate>
${filingMessageXml}
</fees:GetFeesCalculationRequestMessage>
</w:GetFeesCalculationRequest></soap:Body></soap:Envelope>`
}

export function parseTylerFeesCalculationResponse(xml) {
  const doc = parseXml(xml)
  const status = byLocalName(doc.documentElement, 'MessageStatus') || (() => {
    let found = null
    for (const el of Array.from(doc.getElementsByTagName('*'))) if (el.localName === 'MessageStatus') { found = el; break }
    return found
  })()
  const statusCode = status ? text(byLocalName(status, 'MessageStatusCode')) : ''
  if (statusCode !== 'Success') throw new Error('Tyler did not report fee calculation success.')
  const charges = Array.from(doc.getElementsByTagName('*'))
    .filter((n) => n.localName === 'AllowanceCharge')
    .map((el) => {
      const amountText = text(byLocalName(el, 'Amount'))
      return Object.freeze({ reason: text(byLocalName(el, 'AllowanceChargeReason')), amountCents: Math.round(Number(amountText) * 100) })
    })
  let totalAmountCents = 0
  for (const el of Array.from(doc.getElementsByTagName('*'))) {
    if (el.localName === 'FeesCalculationAmount') {
      const amountText = text(byLocalName(el, 'Amount'))
      totalAmountCents = Math.round(Number(amountText) * 100)
      break
    }
  }
  return Object.freeze({ totalAmountCents, charges: Object.freeze(charges) })
}

export function createTylerFeesClient({ http, endpoint, signingCertificatePem, signingPrivateKeyPem, trustedResponseCertificatePem, approvedCertificateSha256, approvedCertificateSha256Allowlist, environment = 'stage' } = {}) {
  const transport = createTylerStageTransport({
    http, endpoint, signingCertificatePem, signingPrivateKeyPem,
    trustedResponseCertificatePem, approvedCertificateSha256, approvedCertificateSha256Allowlist, environment,
  })
  return Object.freeze({
    async getFeesCalculation({ messageId, sendingMdeLocationId, courtId, filingMessageXml }) {
      const unsignedXml = buildGetFeesCalculationSoap({ messageId, sendingMdeLocationId, courtId, filingMessageXml })
      const responseXml = await transport.postSignedSoap({ unsignedXml, soapAction: GET_FEES_CALCULATION_ACTION })
      return parseTylerFeesCalculationResponse(responseXml)
    },
  })
}
