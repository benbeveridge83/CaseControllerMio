// Read-only Tyler EFM operator probe — STAGE or PRODUCTION.
//
// Authenticates as a firm user and retrieves (never creates, submits, or pays):
//   - GetPaymentAccountList / GetPaymentAccountTypeList (firm payment accounts)
//   - GetServiceContactList (firm e-service contacts)
//   - GetFilingList (limited filing history) + GetFilingStatus (fees/docs/status)
//   - GetServiceInformation (case service recipients)
//
// Secrets come from the environment only — never from source, git, browser, or
// logs. The account password is used once and never printed; the returned
// PasswordHash is held in memory for the UserNameHeader and never printed.
//
//   $env:TYLER_ENVIRONMENT='production'              # 'stage' (safe default) or 'production'
//   $env:TYLER_SIGNING_CERT_PEM='-----BEGIN CERTIFICATE-----...'
//   $env:TYLER_SIGNING_KEY_PEM='-----BEGIN PRIVATE KEY-----...'
//   $env:TYLER_USER_EMAIL='service@beveridgelawfirm.com'
//   $env:TYLER_USER_PASSWORD='...'                   # used once, never logged
//   $env:TYLER_SENDING_MDE_LOCATION_ID='https://...' # EFSP MDE id (from Tyler)
//   $env:TYLER_FILING_LIMIT='3'                      # optional cap on filing detail
//   node scripts/tyler-readonly-probe.mjs
import { createTylerUserServiceClient } from '../lib/efiling/tylerUserServiceClient.js'
import { createTylerFirmServiceClient } from '../lib/efiling/tylerFirmServiceClient.js'
import { createTylerDataRetrievalClient } from '../lib/efiling/tylerDataRetrieval.js'

const environment = process.env.TYLER_ENVIRONMENT || 'stage'
const cert = process.env.TYLER_SIGNING_CERT_PEM || ''
const key = process.env.TYLER_SIGNING_KEY_PEM || ''
const email = process.env.TYLER_USER_EMAIL || ''
const password = process.env.TYLER_USER_PASSWORD || ''
const sendingMdeLocationId = process.env.TYLER_SENDING_MDE_LOCATION_ID || ''
const filingLimit = Math.max(1, Number.parseInt(process.env.TYLER_FILING_LIMIT || '3', 10) || 3)

const base = environment === 'production' ? 'https://texas.tylertech.cloud' : 'https://texas-stage.tylertech.cloud'
const userEp = process.env.TYLER_ENDPOINT_USER || `${base}/EFM/EFMUserService.svc`
const firmEp = process.env.TYLER_ENDPOINT_FIRM || `${base}/EFM/EFMFirmService.svc`
const filingReviewEp = process.env.TYLER_ENDPOINT_FILING_REVIEW || `${base}/efm/v5/FilingReviewService.svc`
const courtRecordEp = process.env.TYLER_ENDPOINT_COURT_RECORD || `${base}/efm/v5/CourtRecordService.svc`

function redactAccount(a) {
  return { id: a.paymentAccountId, name: a.accountName, type: a.typeCode, typeDescription: a.typeDescription, last4: a.cardLast4, active: a.active }
}
function redactContact(c) {
  return { id: c.serviceContactId, name: c.name, email: c.email, firm: c.firm, inFirmMasterList: c.isInFirmMasterList }
}
function redactFiling(f) {
  return { envelopeId: f.envelopeId, filingId: f.filingId, filedDate: f.filedDate, status: f.status, caseNumber: f.caseNumber, caseTitle: f.caseTitle, filingProvider: f.filingProvider, sendingMdeLocationId: f.sendingMdeLocationId }
}

if (!cert.includes('BEGIN CERTIFICATE') || !key.includes('PRIVATE KEY') || !email || !password) {
  console.error('Missing TYLER_SIGNING_CERT_PEM / TYLER_SIGNING_KEY_PEM / TYLER_USER_EMAIL / TYLER_USER_PASSWORD')
  process.exit(2)
}
if (!sendingMdeLocationId) {
  console.warn('TYLER_SENDING_MDE_LOCATION_ID is empty — the request still sends the element, but Tyler may reject an empty EFSP MDE id. Obtain it from Tyler before production use.')
}


try {
  const userClient = createTylerUserServiceClient({ endpoint: userEp, signingCertificatePem: cert, signingPrivateKeyPem: key, environment })
  const firmClient = createTylerFirmServiceClient({ endpoint: firmEp, signingCertificatePem: cert, signingPrivateKeyPem: key, environment })
  const filingClient = createTylerDataRetrievalClient({ endpoint: filingReviewEp, signingCertificatePem: cert, signingPrivateKeyPem: key, sendingMdeLocationId, environment })
  const courtClient = createTylerDataRetrievalClient({ endpoint: courtRecordEp, signingCertificatePem: cert, signingPrivateKeyPem: key, sendingMdeLocationId, environment })

  const auth = await userClient.authenticateUser(email, password)
  const header = { userName: email, password: auth.passwordHash }

  const [accounts, types, contacts] = await Promise.all([
    firmClient.getPaymentAccountList(header),
    firmClient.getPaymentAccountTypeList(header),
    firmClient.getServiceContactList(header),
  ])

  const filings = await filingClient.getFilingList({
    messageId: 'readonly-' + Date.now(),
    courtId: '',
    ...(process.env.TYLER_FILING_CASE_NUMBER ? { caseNumber: process.env.TYLER_FILING_CASE_NUMBER } : {}),
    ...(process.env.TYLER_FILING_START_DATE ? { startDate: process.env.TYLER_FILING_START_DATE } : {}),
    ...(process.env.TYLER_FILING_END_DATE ? { endDate: process.env.TYLER_FILING_END_DATE } : {}),
  }, header)

  const details = []
  for (const f of filings.slice(0, filingLimit)) {
    const [status, serviceInfo] = await Promise.all([
      filingClient.getFilingStatus({ messageId: 'status-' + f.filingId, courtId: f.court, filingId: f.filingId }, header).catch((e) => ({ error: e.message, filingId: f.filingId })),
      f.caseTrackingId
        ? courtClient.getServiceInformation({ messageId: 'svc-' + f.filingId, courtId: f.court, caseTrackingId: f.caseTrackingId }, header).catch((e) => ({ error: e.message }))
        : Promise.resolve([]),
    ])
    details.push({
      filing: redactFiling(f),
      status: status?.error ? { error: status.error } : {
        status: status.status,
        statusText: status.statusText,
        docketDate: status.docketDate,
        acceptDate: status.acceptDate,
        envelopeFees: status.envelopeFees,
        filingFees: status.filingFees,
        payment: status.payment,
        documents: status.documents.map((d) => ({ fileName: d.fileName, uri: d.uri, pageCount: d.pageCount })),
        serviceRecipients: status.serviceRecipients,
      },
      caseServiceRecipients: Array.isArray(serviceInfo) ? serviceInfo.map((r) => ({ id: r.serviceContactId, name: r.name, email: r.email, firm: r.firm })) : serviceInfo,
    })
  }

  console.log(JSON.stringify({
    authenticatedAs: auth.email,
    userId: auth.userId,
    environment,
    accounts: accounts.map(redactAccount),
    accountTypes: types,
    serviceContacts: contacts.map(redactContact),
    filingCount: filings.length,
    filings: details,
  }, null, 2))
} catch (error) {
  console.error('RESULT=FAILURE ' + (error?.message || error))
  process.exit(1)
}

console.error(`READ-ONLY probe: environment=${environment} firm=${firmEp}`)
