// Read-only data-retrieval parser + client tests. Synthetic fixtures matching
// Tyler's GetFilingList / GetServiceInformation sample shapes.
import test from 'node:test'
import assert from 'node:assert/strict'
import { parseTylerFilingListResponse, parseTylerServiceInformationResponse, parseTylerFilingStatusResponse, createTylerDataRetrievalClient } from '../lib/efiling/tylerDataRetrieval.js'
import { makeSyntheticIdentity } from './helpers/syntheticIdentity.js'

const identity = makeSyntheticIdentity()

const FILING_LIST = `<GetFilingListResponseMessage>
  <MessageStatus><MessageStatusCode>Success</MessageStatusCode></MessageStatus>
  <ecf:MatchingFiling xmlns:ecf="https://docs.oasis-open.org/legalxml-courtfiling/ns/v5.0/ecf" xmlns:nc="http://release.niem.gov/niem/niem-core/4.0/" xmlns:common="urn:tyler:ecf:v5.0:extensions:common">
    <common:MatchingFilingAugmentation><common:FilingProvider><nc:OrganizationName>OFS EFSP Filing Interface</nc:OrganizationName></common:FilingProvider></common:MatchingFilingAugmentation>
    <nc:DocumentFiledDate><nc:DateTime>2007-06-06T14:20:47.0Z</nc:DateTime></nc:DocumentFiledDate>
    <nc:DocumentIdentification><nc:IdentificationID>3121</nc:IdentificationID><nc:IdentificationCategoryDescriptionText>envelopeID</nc:IdentificationCategoryDescriptionText></nc:DocumentIdentification>
    <nc:DocumentIdentification><nc:IdentificationID>f4ee599a-c9f8-4e77-9937-65ae754a3494</nc:IdentificationID><nc:IdentificationCategoryDescriptionText>filingID</nc:IdentificationCategoryDescriptionText></nc:DocumentIdentification>
    <ecf:DocumentAugmentation><ecf:DocumentFiler><nc:EntityPerson><nc:PersonName><nc:PersonFullName>John Stevens</nc:PersonFullName></nc:PersonName></nc:EntityPerson></ecf:DocumentFiler></ecf:DocumentAugmentation>
    <ecf:SendingMDELocationID><nc:IdentificationID>https://efilingmanager.com:8000</nc:IdentificationID></ecf:SendingMDELocationID>
    <j:CaseCourt xmlns:j="http://release.niem.gov/niem/domains/jxdm/6.1/"><nc:OrganizationIdentification><nc:IdentificationID>harris:dc</nc:IdentificationID></nc:OrganizationIdentification></j:CaseCourt>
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
  assert.equal(f.filerName, 'John Stevens')
  assert.equal(f.court, 'harris:dc')
  assert.equal(f.filingProvider, 'OFS EFSP Filing Interface')
  assert.equal(f.sendingMdeLocationId, 'https://efilingmanager.com:8000')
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

const FILING_STATUS = `<GetFilingStatusResponseMessage>
  <MessageStatus><MessageStatusCode>Success</MessageStatusCode></MessageStatus>
  <fsr:MatchingFiling xmlns:fsr="x" xmlns:nc="http://release.niem.gov/niem/niem-core/4.0/" xmlns:ecf="https://docs.oasis-open.org/legalxml-courtfiling/ns/v5.0/ecf" xmlns:common="urn:tyler:ecf:v5.0:extensions:common" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2">
    <nc:DocumentIdentification><nc:IdentificationID>16200</nc:IdentificationID><nc:IdentificationCategoryDescriptionText>envelopeID</nc:IdentificationCategoryDescriptionText></nc:DocumentIdentification>
    <nc:DocumentIdentification><nc:IdentificationID>bf19879d-0e13-4a5b-80a7-e05a141eafbf</nc:IdentificationID><nc:IdentificationCategoryDescriptionText>filingID</nc:IdentificationCategoryDescriptionText></nc:DocumentIdentification>
    <nc:DocumentSubmitter><nc:EntityPerson><nc:PersonName><nc:PersonFullName>Stephen Edward Ambrose</nc:PersonFullName></nc:PersonName></nc:EntityPerson><common:FirmName>Parker Smith</common:FirmName></nc:DocumentSubmitter>
    <ecf:FilingStatus><nc:StatusDescriptionText>filing has been accepted by the court</nc:StatusDescriptionText><ecf:FilingReviewStatusCode>accepted</ecf:FilingReviewStatusCode></ecf:FilingStatus>
    <common:Payment><common:AccountName>My Visa</common:AccountName><common:CardType>VISA</common:CardType><common:CardLast4>3390</common:CardLast4><common:TransactionAmount><nc:Amount>35.00</nc:Amount></common:TransactionAmount><common:TransactionID>2250</common:TransactionID></common:Payment>
    <common:EnvelopeFee>
      <cac:AllowanceCharge><cac:ChargeIndicator>true</cac:ChargeIndicator><cac:AllowanceChargeReason>Convenience Fee</cac:AllowanceChargeReason><cac:Amount currencyID="USD">5.00</cac:Amount></cac:AllowanceCharge>
      <cac:AllowanceCharge><cac:ChargeIndicator>true</cac:ChargeIndicator><cac:AllowanceChargeReason>Grand Total</cac:AllowanceChargeReason><cac:Amount currencyID="USD">29.68</cac:Amount></cac:AllowanceCharge>
    </common:EnvelopeFee>
    <common:FilingFee>
      <cac:AllowanceCharge><cac:ChargeIndicator>true</cac:ChargeIndicator><cac:AllowanceChargeReason>Mail Service Fee</cac:AllowanceChargeReason><cac:Amount currencyID="USD">6</cac:Amount></cac:AllowanceCharge>
    </common:FilingFee>
    <common:ServiceRecipient><common:Status>Sent</common:Status><common:RecipientPerson><nc:EntityPerson><nc:PersonName><nc:PersonGivenName>Steve</nc:PersonGivenName><nc:PersonSurName>Smith</nc:PersonSurName></nc:PersonName></nc:EntityPerson></common:RecipientPerson><nc:ContactEmailID>steve.smith@email.com</nc:ContactEmailID><common:FirmName>Smith Law</common:FirmName></common:ServiceRecipient>
    <ecf:LeadDocumentReview><ecf:ReviewedDocument><ecf:DocumentAugmentation><ecf:DocumentRendition><nc:Attachment><common:AttachmentAugmentation><common:OriginalFileName>Original - test3pdf.pdf</common:OriginalFileName><common:PageCount>20</common:PageCount></common:AttachmentAugmentation><nc:BinaryURI>https://download.example/stamped.pdf</nc:BinaryURI></nc:Attachment></ecf:DocumentRendition></ecf:DocumentAugmentation></ecf:ReviewedDocument></ecf:LeadDocumentReview>
    <nc:Case><nc:CaseTitleText>Test vs Test</nc:CaseTitleText><ecf:CaseAugmentation><ecf:CaseTrackingID><nc:IdentificationID>bf19879d-0e13-4a5b-80a7-e05a141eafbf</nc:IdentificationID></ecf:CaseTrackingID><nc:CaseNumberText xmlns:nc="http://release.niem.gov/niem/domains/jxdm/6.1/">CV-2012-0144</nc:CaseNumberText></ecf:CaseAugmentation></nc:Case>
  </fsr:MatchingFiling>
</GetFilingStatusResponseMessage>`


test('parseTylerFilingStatusResponse extracts status, fees, documents, and service recipients', () => {
  const s = parseTylerFilingStatusResponse(FILING_STATUS)
  assert.equal(s.envelopeId, '16200')
  assert.equal(s.filingId, 'bf19879d-0e13-4a5b-80a7-e05a141eafbf')
  assert.equal(s.status, 'accepted')
  assert.equal(s.statusText, 'filing has been accepted by the court')
  assert.equal(s.caseNumber, 'CV-2012-0144')
  assert.equal(s.caseTitle, 'Test vs Test')
  assert.equal(s.filerName, 'Stephen Edward Ambrose')
  assert.equal(s.filerFirm, 'Parker Smith')
  // Assessed fees: ChargeIndicator true, distinguished from informational lines.
  assert.equal(s.envelopeFees.length, 2)
  assert.equal(s.envelopeFees[0].reason, 'Convenience Fee')
  assert.equal(s.envelopeFees[0].amount, '5.00')
  assert.equal(s.envelopeFees[0].chargeIndicator, true)
  assert.equal(s.filingFees.length, 1)
  assert.equal(s.filingFees[0].reason, 'Mail Service Fee')
  // Payment metadata (no account token, no full card number).
  assert.equal(s.payment.accountName, 'My Visa')
  assert.equal(s.payment.cardLast4, '3390')
  assert.equal(s.payment.transactionAmount, '35.00')
  // File-stamped document download URL.
  assert.equal(s.documents.length, 1)
  assert.equal(s.documents[0].fileName, 'Original - test3pdf.pdf')
  assert.equal(s.documents[0].uri, 'https://download.example/stamped.pdf')
  // Service recipients.
  assert.equal(s.serviceRecipients.length, 1)
  assert.equal(s.serviceRecipients[0].name, 'Steve Smith')
  assert.equal(s.serviceRecipients[0].firm, 'Smith Law')
  assert.equal(s.serviceRecipients[0].status, 'Sent')
})



test('getFilingStatus posts a WCF-signed request keyed by filing id and parses it', async () => {
  const calls = []
  const http = async (url, options) => {
    calls.push({ url, options })
    return { ok: true, status: 200, headers: { get: () => 'text/xml' }, text: async () => FILING_STATUS }
  }
  const client = createTylerDataRetrievalClient({
    http, endpoint: 'https://stage.example.test/efm/v5/FilingReviewService.svc',
    signingCertificatePem: identity.certificatePem,
    signingPrivateKeyPem: identity.privateKeyPem,
    environment: 'stage',
    sendingMdeLocationId: 'https://efsp.example/mio',
  })
  const s = await client.getFilingStatus({ messageId: 'm1', courtId: 'harris:dc', filingId: 'bf19879d-0e13-4a5b-80a7-e05a141eafbf' }, { userName: 'u@x.com', password: 'hash' })
  assert.equal(s.filingId, 'bf19879d-0e13-4a5b-80a7-e05a141eafbf')
  assert.equal(calls[0].options.headers.SOAPAction, 'https://docs.oasis-open.org/legalxml-courtfiling/ns/v5.0WSDL/FilingReviewMDE/GetFilingStatus')
  assert.match(calls[0].options.body, /GetFilingStatusRequest/)
  assert.match(calls[0].options.body, /bf19879d-0e13-4a5b-80a7-e05a141eafbf/)
  assert.match(calls[0].options.body, /SendingMDELocationID/)
  assert.match(calls[0].options.body, /https:\/\/efsp\.example\/mio/)
})
