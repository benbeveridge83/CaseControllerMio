// Read-only data-retrieval parser + client tests. Synthetic fixtures matching
// Tyler's GetFilingList / GetServiceInformation sample shapes.
import test from 'node:test'
import assert from 'node:assert/strict'
import { parseTylerFilingListResponse, parseTylerServiceInformationResponse, createTylerDataRetrievalClient } from '../lib/efiling/tylerDataRetrieval.js'
import { makeSyntheticIdentity } from './helpers/syntheticIdentity.js'

const identity = makeSyntheticIdentity()

const FILING_LIST = `<GetFilingListResponseMessage>
  <MessageStatus><MessageStatusCode>Success</MessageStatusCode></MessageStatus>
  <ecf:MatchingFiling xmlns:ecf="https://docs.oasis-open.org/legalxml-courtfiling/ns/v5.0/ecf" xmlns:nc="http://release.niem.gov/niem/niem-core/4.0/">
    <nc:DocumentFiledDate><nc:DateTime>2007-06-06T14:20:47.0Z</nc:DateTime></nc:DocumentFiledDate>
    <nc:DocumentIdentification><nc:IdentificationID>3121</nc:IdentificationID><nc:IdentificationCategoryDescriptionText>envelopeID</nc:IdentificationCategoryDescriptionText></nc:DocumentIdentification>
    <nc:DocumentIdentification><nc:IdentificationID>f4ee599a-c9f8-4e77-9937-65ae754a3494</nc:IdentificationID><nc:IdentificationCategoryDescriptionText>filingID</nc:IdentificationCategoryDescriptionText></nc:DocumentIdentification>
    <ecf:FilingStatus><ecf:FilingReviewStatusCode>accepted</ecf:FilingReviewStatusCode></ecf:FilingStatus>
    <ecf:LeadDocumentReview><ecf:ReviewedDocument><nc:DocumentTitleText>Some filing description</nc:DocumentTitleText></ecf:ReviewedDocument></ecf:LeadDocumentReview>
    <nc:Case><nc:CaseTitleText>Jane Doe vs. John Doe</nc:CaseTitleText><ecf:CaseAugmentation><ecf:CaseTrackingID><nc:IdentificationID>d4ee599a-c9f8-4e77-9937-65ae754a3494</nc:IdentificationID></ecf:CaseTrackingID><j:CaseNumberText xmlns:j="http://release.niem.gov/niem/domains/jxdm/6.1/">CV-2000-10</j:CaseNumberText></ecf:CaseAugmentation></nc:Case>
  </ecf:MatchingFiling>
</GetFilingListResponseMessage>`

const SERVICE_INFO = `<GetServiceInformationResponseMessage>
  <MessageStatus><MessageStatusCode>Success</MessageStatusCode></MessageStatus>
  <sir:ServiceRecipient xmlns:sir="x" xmlns:nc="http://release.niem.gov/niem/niem-core/4.0/">
    <nc:EntityPerson>
      <nc:PersonName><nc:PersonGivenName>John</nc:PersonGivenName><nc:PersonSurName>Smith</nc:PersonSurName></nc:PersonName>
      <ecf:PersonAugmentation xmlns:ecf="https://docs.oasis-open.org/legalxml-courtfiling/ns/v5.0/ecf">
        <ecf:ElectronicServiceInformation>
          <c:ServiceRecipient xmlns:c="urn:tyler:ecf:v5.0:extensions:common">
            <c:ServiceContactID><nc:IdentificationID>E1C33A70-C72F-41EE-AC90-6345E84C25F2</nc:IdentificationID></c:ServiceContactID>
            <c:FirmName>Smith and Sons</c:FirmName>
          </c:ServiceRecipient>
        </ecf:ElectronicServiceInformation>
        <nc:ContactInformation><nc:ContactEmailID>john.smith@email.com</nc:ContactEmailID><nc:ContactMailingAddress><nc:LocationStreet><nc:StreetFullText>500 Main St.</nc:StreetFullText></nc:LocationStreet><nc:LocationCityName>Seattle</nc:LocationCityName></nc:ContactMailingAddress></nc:ContactInformation>
      </ecf:PersonAugmentation>
    </nc:EntityPerson>
  </sir:ServiceRecipient>
</GetServiceInformationResponseMessage>`

test('parseTylerFilingListResponse extracts envelope, filing, status, and case fields', () => {
  const filings = parseTylerFilingListResponse(FILING_LIST)
  assert.equal(filings.length, 1)
  const f = filings[0]
  assert.equal(f.envelopeId, '3121')
  assert.equal(f.filingId, 'f4ee599a-c9f8-4e77-9937-65ae754a3494')
  assert.equal(f.status, 'accepted')
  assert.equal(f.caseNumber, 'CV-2000-10')
  assert.equal(f.caseTrackingId, 'd4ee599a-c9f8-4e77-9937-65ae754a3494')
  assert.equal(f.caseTitle, 'Jane Doe vs. John Doe')
  assert.equal(f.filingDescription, 'Some filing description')
})

test('parseTylerServiceInformationResponse extracts service contact id, name, email, firm', () => {
  const recipients = parseTylerServiceInformationResponse(SERVICE_INFO)
  assert.equal(recipients.length, 1)
  const r = recipients[0]
  assert.equal(r.serviceContactId, 'E1C33A70-C72F-41EE-AC90-6345E84C25F2')
  assert.equal(r.name, 'John Smith')
  assert.equal(r.email, 'john.smith@email.com')
  assert.equal(r.firm, 'Smith and Sons')
  assert.match(r.address, /500 Main St\./)
})

test('getFilingList posts a WCF-signed request and parses the response', async () => {
  const calls = []
  const http = async (url, options) => {
    calls.push({ url, options })
    return { ok: true, status: 200, headers: { get: () => 'text/xml' }, text: async () => FILING_LIST }
  }
  const client = createTylerDataRetrievalClient({
    http, endpoint: 'https://stage.example.test/efm/v5/FilingReviewService.svc',
    signingCertificatePem: identity.certificatePem,
    signingPrivateKeyPem: identity.privateKeyPem,
    environment: 'stage',
  })
  const filings = await client.getFilingList({ messageId: 'm1', courtId: 'harris:dc', caseNumber: 'CV-2000-10' }, { userName: 'u@x.com', password: 'hash' })
  assert.equal(filings.length, 1)
  assert.equal(calls[0].options.headers.SOAPAction, 'https://docs.oasis-open.org/legalxml-courtfiling/ns/v5.0WSDL/FilingReviewMDE/GetFilingList')
  assert.match(calls[0].options.body, /GetFilingListRequest/)
  assert.match(calls[0].options.body, /CV-2000-10/)
})
