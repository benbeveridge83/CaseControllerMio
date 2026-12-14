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

export const GET_FILING_LIST_ACTION = 'https://docs.oasis-open.org/legalxml-courtfiling/ns/v5.0WSDL/FilingReviewMDE/GetFilingList'
export const GET_SERVICE_INFORMATION_ACTION = 'https://docs.oasis-open.org/legalxml-courtfiling/ns/v5.0WSDL/CourtRecordMDE/GetServiceInformation'

function byLocalName(node, localName) {
  return Array.from(node?.childNodes || []).find((n) => n.nodeType === 1 && n.localName === localName) || null
}
function text(node) { return String(node?.textContent || '').trim() }
function parseXml(xml) {
  if (typeof xml !== 'string' || !xml.trim() || Buffer.byteLength(xml, 'utf8') > 8 * 1024 * 1024) throw new Error('Invalid response payload.')
  const doc = new DOMParser({ onError(level, msg) { if (level !== 'warning') throw new Error('Invalid XML: ' + msg) } }).parseFromString(xml, 'application/xml')
  if (!doc?.documentElement || doc.documentElement.localName === 'parsererror') throw new Error('Invalid XML.')
  return doc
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

export function parseTylerFilingListResponse(xml) {
  const doc = parseXml(xml)
  const filings = Array.from(doc.getElementsByTagName('*'))
    .filter((n) => n.localName === 'MatchingFiling')
    .map((el) => {
      const ids = identifications(el)
      const caseEl = firstDescendant(el, 'Case')
      const reviewed = firstDescendant(el, 'ReviewedDocument')
      const filedDate = firstDescendant(el, 'DocumentFiledDate')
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
        filerName: text(firstDescendant(el, 'PersonFullName')),
      })
    })
  return Object.freeze(filings)
}

export function parseTylerServiceInformationResponse(xml) {
  const doc = parseXml(xml)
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
function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c])) }

function commonHeader(messageId, courtId) {
  return `<nc:DocumentIdentification><nc:IdentificationID>${esc(messageId)}</nc:IdentificationID><nc:IdentificationCategoryDescriptionText>messageID</nc:IdentificationCategoryDescriptionText><nc:IdentificationSourceText>FilingAssembly</nc:IdentificationSourceText></nc:DocumentIdentification>` +
    `<j:CaseCourt><nc:OrganizationIdentification><nc:IdentificationID>${esc(courtId || '')}</nc:IdentificationID></nc:OrganizationIdentification></j:CaseCourt>` +
    `<nc:DocumentPostDate><nc:DateTime>${new Date().toISOString()}</nc:DateTime></nc:DocumentPostDate>`
}

// Returns SOAP body content (the wrappers element), not the full envelope.
function buildGetFilingListBody({ messageId, courtId, caseTrackingId, caseNumber, startDate, endDate, envelopeId } = {}) {
  const criteria = '' +
    (caseTrackingId ? `<ecf:CaseTrackingID><nc:IdentificationID>${esc(caseTrackingId)}</nc:IdentificationID></ecf:CaseTrackingID>` : '') +
    (caseNumber ? `<j:CaseNumberText>${esc(caseNumber)}</j:CaseNumberText>` : '') +
    (envelopeId ? `<nc:DocumentIdentification><nc:IdentificationID>${esc(envelopeId)}</nc:IdentificationID></nc:DocumentIdentification>` : '') +
    ((startDate || endDate) ? `<nc:DateRange>${startDate ? `<nc:StartDate><nc:Date>${esc(startDate)}</nc:Date></nc:StartDate>` : ''}${endDate ? `<nc:EndDate><nc:Date>${esc(endDate)}</nc:Date></nc:EndDate>` : ''}</nc:DateRange>` : '')
  return `<w:GetFilingListRequest xmlns:w="${WRAPPERS}"><flr:GetFilingListRequestMessage xmlns:flr="${FILING_LIST_REQ}" xmlns:nc="${NC}" xmlns:j="${J}" xmlns:ecf="${ECF}">${commonHeader(messageId, courtId)}<flr:FilingListQueryCriteria>${criteria}</flr:FilingListQueryCriteria></flr:GetFilingListRequestMessage></w:GetFilingListRequest>`
}

function buildGetServiceInformationBody({ messageId, courtId, caseTrackingId } = {}) {
  return `<w:GetServiceInformationRequest xmlns:w="${WRAPPERS}"><sir:GetServiceInformationRequestMessage xmlns:sir="${SERVICE_INFO_REQ}" xmlns:nc="${NC}" xmlns:j="${J}" xmlns:ecf="${ECF}">${commonHeader(messageId, courtId)}<ecf:CaseTrackingID><nc:IdentificationID>${esc(caseTrackingId)}</nc:IdentificationID></ecf:CaseTrackingID><j:CaseNumberText/></sir:GetServiceInformationRequestMessage></w:GetServiceInformationRequest>`
}

export function createTylerDataRetrievalClient({ http, endpoint, signingCertificatePem, signingPrivateKeyPem, environment = 'stage' } = {}) {
  const transport = createTylerStageTransport({ http, endpoint, signingCertificatePem, signingPrivateKeyPem, environment })
  async function call(bodyXml, soapAction, parser, userNameHeader) {
    const responseXml = await transport.postWcfSoap({ bodyXml, soapAction, userNameHeader })
    return parser(responseXml)
  }
  return Object.freeze({
    getFilingList: (criteria, userNameHeader) => call(buildGetFilingListBody(criteria), GET_FILING_LIST_ACTION, parseTylerFilingListResponse, userNameHeader),
    getServiceInformation: (criteria, userNameHeader) => call(buildGetServiceInformationBody(criteria), GET_SERVICE_INFORMATION_ACTION, parseTylerServiceInformationResponse, userNameHeader),
  })
}

