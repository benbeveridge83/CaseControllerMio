// Synthetic tests for the Tyler read-only data-retrieval parsers. No network, no
// live data. DEPENDENCIES (not present in this isolated folder, must be copied
// from the repo): @xmldom/xmldom, and lib/efiling/tylerStageTransport.js (imported
// transitively by tylerDataRetrieval.js). Run with `node --test` once present.
import test from 'node:test'
import assert from 'node:assert/strict'
import { parseTylerFilingListResponse, parseTylerFilingStatusResponse } from '../lib/efiling/tylerDataRetrieval.js'

const NC = 'http://release.niem.gov/niem/niem-core/4.0/'
const J = 'http://release.niem.gov/niem/domains/jxdm/6.1/'

function ident(id, cat) {
  return `<nc:DocumentIdentification xmlns:nc="${NC}"><nc:IdentificationID>${id}</nc:IdentificationID><nc:IdentificationCategoryDescriptionText>${cat}</nc:IdentificationCategoryDescriptionText></nc:DocumentIdentification>`
}
function matchingFiling({ envelopeId, filingId, caseNumber, provider, mde, status = 'accepted' }) {
  return `<ecf:MatchingFiling xmlns:ecf="urn:ecf" xmlns:nc="${NC}" xmlns:j="${J}" xmlns:common="urn:common">
    ${ident(envelopeId, 'envelopeID')}${ident(filingId, 'filingID')}
    <common:FilingProvider><nc:OrganizationName>${provider}</nc:OrganizationName></common:FilingProvider>
    <ecf:SendingMDELocationID><nc:IdentificationID>${mde}</nc:IdentificationID></ecf:SendingMDELocationID>
    <j:CaseNumberText>${caseNumber}</j:CaseNumberText>
    <ecf:FilingStatus><ecf:FilingReviewStatusCode>${status}</ecf:FilingReviewStatusCode></ecf:FilingStatus>
  </ecf:MatchingFiling>`
}
function listSuccess(body) {
  return `<GetFilingListResponseMessage xmlns:cbrn="urn:cbrn"><cbrn:MessageStatus><cbrn:MessageStatusCode>Success</cbrn:MessageStatusCode><cbrn:MessageHandlingError><cbrn:ErrorCodeText>0</cbrn:ErrorCodeText></cbrn:MessageHandlingError></cbrn:MessageStatus>${body || ''}</GetFilingListResponseMessage>`
}

test('filing list parses cross-EFSP attribution (prior EFSP vs Mio)', () => {
  const xml = listSuccess(
    matchingFiling({ envelopeId: '3121', filingId: 'f1', caseNumber: 'CV-2000-10', provider: 'OFS EFSP Filing Interface', mde: 'https://efilingmanager.com:8000' }) +
    matchingFiling({ envelopeId: '14951', filingId: 'f2', caseNumber: 'CV-2001-02', provider: 'Case Controller Mio', mde: 'https://case-controller-mio.vercel.app' }),
  )
  const filings = parseTylerFilingListResponse(xml)
  assert.equal(filings.length, 2)
  assert.equal(filings[0].filingProvider, 'OFS EFSP Filing Interface')
  assert.equal(filings[0].sendingMdeLocationId, 'https://efilingmanager.com:8000')
  assert.equal(filings[0].envelopeId, '3121')
  assert.equal(filings[1].filingProvider, 'Case Controller Mio')
  assert.equal(filings[1].caseNumber, 'CV-2001-02')
})

test('filing list returns [] for a successful empty result', () => {
  assert.deepEqual(parseTylerFilingListResponse(listSuccess()), [])
})

test('filing list throws a classified fault on a SOAP Fault (no secret leak)', () => {
  const fault = '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><s:Fault><faultstring>secret-hash-guid</faultstring></s:Fault></s:Body></s:Envelope>'
  let caught = null
  try { parseTylerFilingListResponse(fault) } catch (err) { caught = err }
  assert.ok(caught)
  assert.equal(caught.category, 'soap_fault')
  assert.ok(!String(caught.message).includes('secret-hash-guid'))
})

test('filing list throws on unsuccessful MessageStatusCode', () => {
  const xml = '<GetFilingListResponseMessage xmlns:cbrn="urn:cbrn"><cbrn:MessageStatus><cbrn:MessageStatusCode>Failure</cbrn:MessageStatusCode></cbrn:MessageStatus></GetFilingListResponseMessage>'
  let caught = null
  try { parseTylerFilingListResponse(xml) } catch (err) { caught = err }
  assert.ok(caught)
  assert.equal(caught.category, 'tyler_error')
})

test('filing list throws on non-zero ErrorCodeText', () => {
  const xml = '<GetFilingListResponseMessage xmlns:cbrn="urn:cbrn"><cbrn:MessageStatus><cbrn:MessageHandlingError><cbrn:ErrorCodeText>5</cbrn:ErrorCodeText></cbrn:MessageHandlingError></cbrn:MessageStatus></GetFilingListResponseMessage>'
  let caught = null
  try { parseTylerFilingListResponse(xml) } catch (err) { caught = err }
  assert.ok(caught)
  assert.equal(caught.category, 'tyler_error')
})

test('filing list rejects DOCTYPE/ENTITY payloads (XXE guard)', () => {
  const xxe = '<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><GetFilingListResponseMessage>&xxe;</GetFilingListResponseMessage>'
  assert.throws(() => parseTylerFilingListResponse(xxe), /invalid tyler response payload/i)
})

test('filing status parses assessed fees vs payment, and document metadata', () => {
  const xml = `<GetFilingStatusResponseMessage xmlns:cbrn="urn:cbrn" xmlns:ecf="urn:ecf" xmlns:nc="${NC}" xmlns:common="urn:common">
    <cbrn:MessageStatus><cbrn:MessageStatusCode>Success</cbrn:MessageStatusCode><cbrn:MessageHandlingError><cbrn:ErrorCodeText>0</cbrn:ErrorCodeText></cbrn:MessageHandlingError></cbrn:MessageStatus>
    <ecf:MatchingFiling>
      ${ident('3121', 'envelopeID')}${ident('f1', 'filingID')}
      <ecf:FilingStatus><ecf:FilingReviewStatusCode>accepted</ecf:FilingReviewStatusCode></ecf:FilingStatus>
      <common:StatusDescriptionText>filing has been accepted</common:StatusDescriptionText>
      <ecf:EnvelopeFee><common:AllowanceCharge><common:AllowanceChargeReason>Grand Total</common:AllowanceChargeReason><common:Amount currencyID="USD">12.00</common:Amount><common:ChargeIndicator>true</common:ChargeIndicator></common:AllowanceCharge></ecf:EnvelopeFee>
      <common:Payment><common:CardLast4>3390</common:CardLast4><common:TransactionAmount><common:Amount>12.00</common:Amount></common:TransactionAmount><common:TransactionID>T-1</common:TransactionID><common:OrderID>O-1</common:OrderID></common:Payment>
      <common:Attachment><common:OriginalFileName>stamped.pdf</common:OriginalFileName><common:BinaryURI>https://x/stamped.pdf</common:BinaryURI><common:PageCount>20</common:PageCount></common:Attachment>
    </ecf:MatchingFiling>
  </GetFilingStatusResponseMessage>`
  const s = parseTylerFilingStatusResponse(xml)
  assert.equal(s.status, 'accepted')
  assert.equal(s.envelopeFees.length, 1)
  assert.equal(s.envelopeFees[0].amount, '12.00')
  assert.equal(s.payment.cardLast4, '3390')
  assert.equal(s.documents.length, 1)
  assert.equal(s.documents[0].fileName, 'stamped.pdf')
  assert.equal(s.documents[0].pageCount, '20')
})
