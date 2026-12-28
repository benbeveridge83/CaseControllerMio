// Tyler EFM read-only data-retrieval parsers + client (SERVER ONLY).
// Pulls filing history, case service contacts, and firm service contacts using
// the WCF Basic256 transport + UserNameHeader. No filing is submitted or paid.
import { DOMParser } from '@xmldom/xmldom'
import { createTylerStageTransport } from './tylerStageTransport.js'

const NC = 'http://release.niem.gov/niem/niem-core/4.0/'
const ECF = 'https://docs.oasis-open.org/legalxml-courtfiling/ns/v5.0/ecf'
const J = 'http://release.niem.gov/niem/domains/jxdm/6.1/'
const WRAPPERS = 'https://docs.oasis-open.org/legalxml-courtfiling/ns/v5.0/wrappers'
const FILING_LIST_REQ = 'https://docs.oasis-open.org/legalxml-courtfiling/ns/v5.0/filinglistrequest'
const SERVICE_INFO_REQ = 'https://docs.oasis-open.org/legalxml-courtfiling/ns/v5.0/serviceinformationrequest'
const FILING_STATUS_REQ = 'https://docs.oasis-open.org/legalxml-courtfiling/ns/v5.0/filingstatusrequest'
const SERVICE_INTERACTION_PROFILE = 'urn:oasis:names:tc:legalxml-courtfiling:schema:xsd:WebServicesMessaging-5.0'

export const GET_FILING_LIST_ACTION = 'https://docs.oasis-open.org/legalxml-courtfiling/ns/v5.0WSDL/FilingReviewMDE/GetFilingList'
export const GET_SERVICE_INFORMATION_ACTION = 'https://docs.oasis-open.org/legalxml-courtfiling/ns/v5.0WSDL/CourtRecordMDE/GetServiceInformation'
export const GET_FILING_STATUS_ACTION = 'https://docs.oasis-open.org/legalxml-courtfiling/ns/v5.0WSDL/FilingReviewMDE/GetFilingStatus'

function byLocalName(node, localName) {
  return Array.from(node?.childNodes || []).find((n) => n.nodeType === 1 && n.localName === localName) || null
}
function text(node) { return String(node?.textContent || '').trim() }
function parseXml(xml) {
  if (typeof xml !== 'string' || !xml.trim() || Buffer.byteLength(xml, 'utf8') > 8 * 1024 * 1024 || /<!DOCTYPE|<!ENTITY/i.test(xml))
    throw new Error('Invalid Tyler response payload.')
  const doc = new DOMParser({ onError(level, msg) { if (level !== 'warning') throw new Error('Invalid XML: ' + msg) } }).parseFromString(xml, 'application/xml')
  if (!doc?.documentElement || doc.documentElement.localName === 'parsererror') throw new Error('Invalid XML.')
  return doc
}

// Classified upstream fault. Only the fixed category is surfaced (never raw
// fault text, MessageStatus error text, or ErrorCode).
function raiseTylerFault(category) {
  const err = new Error(category === 'soap_fault' ? 'Tyler returned a SOAP fault.' : 'Tyler returned an error.')
  err.isTylerFault = true
  err.category = category
  throw err
}

// Detect an upstream fault before record parsing — SOAP Fault, unsuccessful
// MessageStatusCode, or a non-zero ErrorCode/ErrorCodeText — so a failed response
// is never misread as a successful (empty) result set.
function detectUpstreamFault(doc) {
  const all = Array.from(doc.getElementsByTagName('*'))
  if (all.some((n) => n.localName === 'Fault')) raiseTylerFault('soap_fault')
  const statusEl = all.find((n) => n.localName === 'MessageStatusCode')
  if (statusEl) {
    const status = text(statusEl)
    if (status && !/^success$/i.test(status)) raiseTylerFault('tyler_error')
  }
  const codeEl = all.find((n) => n.localName === 'ErrorCode' || n.localName === 'ErrorCodeText')
  const code = codeEl ? text(codeEl) : ''
  if (codeEl && code && code !== '0') raiseTylerFault('tyler_error')
}

// Map IdentificationCategoryDescriptionText -> IdentificationID within an element.
function identifications(node) {
  const map = new Map()
  for (const el of Array.from(node.getElementsByTagName('*'))) {
    if (el.localName !== 'DocumentIdentification') continue
    const cat = text(byLocalName(el, 'IdentificationCategoryDescriptionText')).toLowerCase()
    const id = text(byLocalName(el, 'IdentificationID'))
    if (cat && id) { const v = map.get(cat) || []; v.push(id); map.set(cat, v) }
  }
  return map
}
function firstDescendant(node, localName) {
  for (const n of Array.from(node.getElementsByTagName('*'))) if (n.localName === localName) return n
  return null
}

// The EFSP that originally submitted a filing. Tyler reports it two ways:
// common:FilingProvider/nc:OrganizationName and the per-filing
// ecf:SendingMDELocationID. Both are surfaced so Mio can distinguish
// eFileTexas filings from its own.
function efspOf(filingEl) {
  const provider = firstDescendant(filingEl, 'FilingProvider')
  const orgName = provider ? firstDescendant(provider, 'OrganizationName') : null
  const mde = firstDescendant(filingEl, 'SendingMDELocationID')
  const mdeId = mde ? text(byLocalName(mde, 'IdentificationID')) : ''
  return {
    filingProvider: orgName ? text(orgName) : '',
    sendingMdeLocationId: mdeId,
  }
}

function courtOf(filingEl) {
  const court = firstDescendant(filingEl, 'CaseCourt')
  const orgId = court ? firstDescendant(court, 'OrganizationIdentification') : null
  return orgId ? text(byLocalName(orgId, 'IdentificationID')) : ''
}

export function parseTylerFilingListResponse(xml) {
  const doc = parseXml(xml)
  detectUpstreamFault(doc)
  const filings = Array.from(doc.getElementsByTagName('*'))
    .filter((n) => n.localName === 'MatchingFiling')
    .map((el) => {
      const ids = identifications(el)
      const caseEl = firstDescendant(el, 'Case')
      const reviewed = firstDescendant(el, 'ReviewedDocument')
      const filedDate = firstDescendant(el, 'DocumentFiledDate')
      const filer = firstDescendant(el, 'DocumentFiler')
      return Object.freeze({
        envelopeId: (ids.get('envelopeid') || [])[0] || '',
        filingId: (ids.get('filingid') || [])[0] || '',
        filedDate: filedDate ? text(byLocalName(filedDate, 'DateTime')) : '',
        status: text(firstDescendant(el, 'FilingReviewStatusCode')),
        caseTrackingId: (() => {
          const c = firstDescendant(el, 'CaseTrackingID')
          return c ? text(byLocalName(c, 'IdentificationID')) : ''
        })(),
        caseNumber: text(firstDescendant(el, 'CaseNumberText')),
        caseTitle: caseEl ? text(byLocalName(caseEl, 'CaseTitleText')) : '',
        filingDescription: reviewed ? text(byLocalName(reviewed, 'DocumentTitleText')) : '',
        filerName: filer ? text(firstDescendant(filer, 'PersonFullName')) : '',
        court: courtOf(el),
        ...efspOf(el),
      })
    })
  return Object.freeze(filings)
}

export function parseTylerServiceInformationResponse(xml) {
  const doc = parseXml(xml)
  detectUpstreamFault(doc)
  const recipients = Array.from(doc.getElementsByTagName('*'))
    .filter((n) => {
      if (n.localName !== 'ServiceRecipient') return false
      // Exclude the nested common:ServiceRecipient inside the outer one.
      let p = n.parentNode
      while (p) { if (p.nodeType === 1 && p.localName === 'ServiceRecipient') return false; p = p.parentNode }
      return true
    })
    .map((el) => {
      const contactId = firstDescendant(el, 'ServiceContactID')
      const given = text(firstDescendant(el, 'PersonGivenName'))
      const surname = text(firstDescendant(el, 'PersonSurName'))
      const street = text(firstDescendant(el, 'StreetFullText'))
      const city = text(firstDescendant(el, 'LocationCityName'))
      const state = text(firstDescendant(el, 'LocationStateName'))
      const postal = text(firstDescendant(el, 'LocationPostalCode'))
      return Object.freeze({
        serviceContactId: contactId ? text(byLocalName(contactId, 'IdentificationID')) : '',
        name: [given, surname].filter(Boolean).join(' '),
        email: text(firstDescendant(el, 'ContactEmailID')),
        firm: text(firstDescendant(el, 'FirmName')),
        address: [street, city, state, postal].filter(Boolean).join(', '),
      })
    })
  return Object.freeze(recipients)
}
// Extract fee line items from a UBL-style AllowanceCharge list. ChargeIndicator
// distinguishes assessed fees (true) from informational/reference lines (false),
// which matters for the "assessed vs actually charged" distinction.
function allowanceCharges(container) {
  if (!container) return Object.freeze([])
  const items = Array.from(container.getElementsByTagName('*'))
    .filter((n) => n.localName === 'AllowanceCharge')
    .map((ac) => {
      const amountEl = byLocalName(ac, 'Amount')
      const chargeIndicator = text(byLocalName(ac, 'ChargeIndicator'))
      return Object.freeze({
        reason: text(byLocalName(ac, 'AllowanceChargeReason')),
        amount: amountEl ? text(amountEl) : '',
        currency: amountEl ? (String(amountEl.getAttribute?.('currencyID') || '')) : '',
        chargeIndicator: chargeIndicator === '' ? '' : chargeIndicator === 'true',
      })
    })
  return Object.freeze(items)
}

function attachmentDocs(el) {
  return Array.from(el.getElementsByTagName('*'))
    .filter((n) => n.localName === 'Attachment')
    .map((att) => Object.freeze({
      fileName: text(firstDescendant(att, 'OriginalFileName')),
      uri: text(firstDescendant(att, 'BinaryURI')),
      sizeBytes: text(firstDescendant(att, 'BinarySizeValue')),
      pageCount: text(firstDescendant(att, 'PageCount')),
      description: text(firstDescendant(att, 'BinaryDescriptionText')),
      filingComponentCode: text(firstDescendant(att, 'FilingComponentCode')),
      isRedacted: text(firstDescendant(att, 'IsRedactedIndicator')),
    }))
}

// GetFilingStatus (FilingReviewMDE) — the per-filing detail record: status,
// envelope, case identifiers, assessed fees, documents (including file-stamped
// download URLs), and service recipients. Read-only; never charges anything.
export function parseTylerFilingStatusResponse(xml) {
  const doc = parseXml(xml)
  detectUpstreamFault(doc)
  const el = Array.from(doc.getElementsByTagName('*')).find((n) => n.localName === 'MatchingFiling')
  if (!el) throw new Error('Unexpected filing status response (no MatchingFiling).')
  const ids = identifications(el)
  const caseEl = firstDescendant(el, 'Case')
  const statusEl = firstDescendant(el, 'FilingStatus')
  const submitter = firstDescendant(el, 'DocumentSubmitter')
  const payment = firstDescendant(el, 'Payment')
  const txAmount = payment ? firstDescendant(payment, 'TransactionAmount') : null
  const serviceRecipients = Array.from(el.getElementsByTagName('*'))
    .filter((n) => {
      if (n.localName !== 'ServiceRecipient') return false
      let p = n.parentNode
      while (p) { if (p.nodeType === 1 && p.localName === 'ServiceRecipient') return false; p = p.parentNode }
      return true
    })
    .map((r) => {
      const contactId = firstDescendant(r, 'ServiceContactID')
      return Object.freeze({
        serviceContactId: contactId ? text(byLocalName(contactId, 'IdentificationID')) : '',
        name: [text(firstDescendant(r, 'PersonGivenName')), text(firstDescendant(r, 'PersonSurName'))].filter(Boolean).join(' '),
        email: text(firstDescendant(r, 'ContactEmailID')),
        firm: text(firstDescendant(r, 'FirmName')),
        status: text(firstDescendant(r, 'Status')),
      })
    })
  const submittedDate = firstDescendant(el, 'DocumentPostDate')
  return Object.freeze({
    envelopeId: (ids.get('envelopeid') || [])[0] || '',
    filingId: (ids.get('filingid') || [])[0] || '',
    submittedDate: submittedDate ? text(byLocalName(submittedDate, 'DateTime')) : '',
    status: statusEl ? text(firstDescendant(statusEl, 'FilingReviewStatusCode')) : '',
    statusText: text(firstDescendant(el, 'StatusDescriptionText')),
    docketDate: text(firstDescendant(el, 'DocketDate')),
    acceptDate: text(firstDescendant(el, 'AcceptDate')),
    reviewComments: text(firstDescendant(el, 'ReviewCommentsText')),
    rejectReason: text(firstDescendant(el, 'RejectReasonCode')),
    caseTrackingId: (() => { const c = firstDescendant(el, 'CaseTrackingID'); return c ? text(byLocalName(c, 'IdentificationID')) : '' })(),
    caseNumber: text(firstDescendant(el, 'CaseNumberText')),
    caseTitle: caseEl ? text(byLocalName(caseEl, 'CaseTitleText')) : '',
    court: courtOf(el),
    filerName: submitter ? text(firstDescendant(submitter, 'PersonFullName')) : '',
    filerFirm: submitter ? text(firstDescendant(submitter, 'FirmName')) : '',
    // Assessed fees (GetFilingStatus reports what was assessed, not proof of a
    // completed charge). ChargeIndicator true = assessed as a charge.
    envelopeFees: allowanceCharges(firstDescendant(el, 'EnvelopeFee')),
    filingFees: allowanceCharges(firstDescendant(el, 'FilingFee')),
    payment: payment ? Object.freeze({
      accountName: text(byLocalName(payment, 'AccountName')),
      cardType: text(byLocalName(payment, 'CardType')),
      cardLast4: text(byLocalName(payment, 'CardLast4')),
      transactionAmount: txAmount ? text(byLocalName(txAmount, 'Amount')) : '',
      transactionId: text(byLocalName(payment, 'TransactionID')),
      orderId: text(byLocalName(payment, 'OrderID')),
    }) : null,
    documents: Object.freeze(attachmentDocs(el)),
    serviceRecipients: Object.freeze(serviceRecipients),
  })
}

function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c])) }

function commonHeader(messageId, courtId, sendingMdeLocationId) {
  return `<nc:DocumentIdentification><nc:IdentificationID>${esc(messageId)}</nc:IdentificationID><nc:IdentificationCategoryDescriptionText>messageID</nc:IdentificationCategoryDescriptionText><nc:IdentificationSourceText>FilingAssembly</nc:IdentificationSourceText></nc:DocumentIdentification>` +
    `<ecf:SendingMDELocationID><nc:IdentificationID>${esc(sendingMdeLocationId || '')}</nc:IdentificationID></ecf:SendingMDELocationID>` +
    `<ecf:ServiceInteractionProfileCode>${SERVICE_INTERACTION_PROFILE}</ecf:ServiceInteractionProfileCode>` +
    `<j:CaseCourt><nc:OrganizationIdentification><nc:IdentificationID>${esc(courtId || '')}</nc:IdentificationID></nc:OrganizationIdentification></j:CaseCourt>` +
    `<nc:DocumentPostDate><nc:DateTime>${new Date().toISOString()}</nc:DateTime></nc:DocumentPostDate>`
}

// Returns SOAP body content (the wrappers element), not the full envelope.
function buildGetFilingListBody({ messageId, courtId, sendingMdeLocationId, caseTrackingId, caseNumber, startDate, endDate, envelopeId } = {}) {
  const criteria = '' +
    (caseTrackingId ? `<ecf:CaseTrackingID><nc:IdentificationID>${esc(caseTrackingId)}</nc:IdentificationID></ecf:CaseTrackingID>` : '') +
    (caseNumber ? `<j:CaseNumberText>${esc(caseNumber)}</j:CaseNumberText>` : '') +
    (envelopeId ? `<nc:DocumentIdentification><nc:IdentificationID>${esc(envelopeId)}</nc:IdentificationID></nc:DocumentIdentification>` : '') +
    ((startDate || endDate) ? `<nc:DateRange>${startDate ? `<nc:StartDate><nc:Date>${esc(startDate)}</nc:Date></nc:StartDate>` : ''}${endDate ? `<nc:EndDate><nc:Date>${esc(endDate)}</nc:Date></nc:EndDate>` : ''}</nc:DateRange>` : '')
  return `<w:GetFilingListRequest xmlns:w="${WRAPPERS}"><flr:GetFilingListRequestMessage xmlns:flr="${FILING_LIST_REQ}" xmlns:nc="${NC}" xmlns:j="${J}" xmlns:ecf="${ECF}">${commonHeader(messageId, courtId, sendingMdeLocationId)}<flr:FilingListQueryCriteria>${criteria}</flr:FilingListQueryCriteria></flr:GetFilingListRequestMessage></w:GetFilingListRequest>`
}

function buildGetServiceInformationBody({ messageId, courtId, sendingMdeLocationId, caseTrackingId } = {}) {
  return `<w:GetServiceInformationRequest xmlns:w="${WRAPPERS}"><sir:GetServiceInformationRequestMessage xmlns:sir="${SERVICE_INFO_REQ}" xmlns:nc="${NC}" xmlns:j="${J}" xmlns:ecf="${ECF}">${commonHeader(messageId, courtId, sendingMdeLocationId)}<ecf:CaseTrackingID><nc:IdentificationID>${esc(caseTrackingId)}</nc:IdentificationID></ecf:CaseTrackingID><j:CaseNumberText/></sir:GetServiceInformationRequestMessage></w:GetServiceInformationRequest>`
}

// GetFilingStatus query — keyed by the EFM filing identifier (GUID from
// GetFilingList). CaseNumberText is required by schema but unused, so it stays
// empty (verified against the live FilingReviewMDE GetFilingStatus sample).
function buildGetFilingStatusBody({ messageId, courtId, sendingMdeLocationId, filingId } = {}) {
  return `<w:GetFilingStatusRequest xmlns:w="${WRAPPERS}"><fsr:GetFilingStatusRequestMessage xmlns:fsr="${FILING_STATUS_REQ}" xmlns:nc="${NC}" xmlns:j="${J}" xmlns:ecf="${ECF}">${commonHeader(messageId, courtId, sendingMdeLocationId)}<fsr:FilingStatusQueryCriteria><j:CaseNumberText/><nc:DocumentIdentification><nc:IdentificationID>${esc(filingId)}</nc:IdentificationID></nc:DocumentIdentification></fsr:FilingStatusQueryCriteria></fsr:GetFilingStatusRequestMessage></w:GetFilingStatusRequest>`
}

export function createTylerDataRetrievalClient({ http, endpoint, signingCertificatePem, signingPrivateKeyPem, sendingMdeLocationId = '', environment = 'stage' } = {}) {
  const transport = createTylerStageTransport({ http, endpoint, signingCertificatePem, signingPrivateKeyPem, environment })
  async function call(bodyXml, soapAction, parser, userNameHeader) {
    const responseXml = await transport.postWcfSoap({ bodyXml, soapAction, userNameHeader })
    return parser(responseXml)
  }
  const opts = (criteria = {}) => ({ ...criteria, sendingMdeLocationId: criteria.sendingMdeLocationId || sendingMdeLocationId })
  return Object.freeze({
    getFilingList: (criteria, userNameHeader) => call(buildGetFilingListBody(opts(criteria)), GET_FILING_LIST_ACTION, parseTylerFilingListResponse, userNameHeader),
    getServiceInformation: (criteria, userNameHeader) => call(buildGetServiceInformationBody(opts(criteria)), GET_SERVICE_INFORMATION_ACTION, parseTylerServiceInformationResponse, userNameHeader),
    getFilingStatus: (criteria, userNameHeader) => call(buildGetFilingStatusBody(opts(criteria)), GET_FILING_STATUS_ACTION, parseTylerFilingStatusResponse, userNameHeader),
  })
}

