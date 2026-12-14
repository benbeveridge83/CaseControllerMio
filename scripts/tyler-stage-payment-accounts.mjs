// Read-only Tyler Texas Stage probe: AuthenticateUser + GetPaymentAccountList /
// GetPaymentAccountTypeList. Creates nothing and initiates no charge.
//
// Run with secrets in the environment (never in source or logs):
//   TYLER_STAGE_CERT_PEM            X.509 signing certificate (PEM)
//   TYLER_STAGE_KEY_PEM             matching private key (PEM)
//   TYLER_STAGE_USER_EMAIL          Stage account email (ben@beveridgelawfirm.com)
//   TYLER_STAGE_USER_PASSWORD       Stage account password (used once, never logged)
//   TYLER_STAGE_FIRM_ENDPOINT       default https://texas-stage.tylertech.cloud/EFM/EFMFirmService.svc
//   TYLER_STAGE_USER_ENDPOINT       default https://texas-stage.tylertech.cloud/EFM/EFMUserService.svc
//
// Example:
//   node scripts/tyler-stage-payment-accounts.mjs
import { createTylerUserServiceClient } from '../lib/efiling/tylerUserServiceClient.js'
import { createTylerFirmServiceClient } from '../lib/efiling/tylerFirmServiceClient.js'

const cert = process.env.TYLER_STAGE_CERT_PEM || ''
const key = process.env.TYLER_STAGE_KEY_PEM || ''
const email = process.env.TYLER_STAGE_USER_EMAIL || ''
const password = process.env.TYLER_STAGE_USER_PASSWORD || ''
const firmEp = process.env.TYLER_STAGE_FIRM_ENDPOINT || 'https://texas-stage.tylertech.cloud/EFM/EFMFirmService.svc'
const userEp = process.env.TYLER_STAGE_USER_ENDPOINT || 'https://texas-stage.tylertech.cloud/EFM/EFMUserService.svc'

if (!cert.includes('BEGIN CERTIFICATE') || !key.includes('PRIVATE KEY') || !email || !password) {
  console.error('Missing TYLER_STAGE_CERT_PEM / TYLER_STAGE_KEY_PEM / TYLER_STAGE_USER_EMAIL / TYLER_STAGE_USER_PASSWORD')
  process.exit(2)
}

try {
  const userClient = createTylerUserServiceClient({ endpoint: userEp, signingCertificatePem: cert, signingPrivateKeyPem: key, environment: 'stage' })
  const firmClient = createTylerFirmServiceClient({ endpoint: firmEp, signingCertificatePem: cert, signingPrivateKeyPem: key, environment: 'stage' })

  const auth = await userClient.authenticateUser(email, password)
  const header = { userName: email, password: auth.passwordHash }
  const [accounts, types] = await Promise.all([
    firmClient.getPaymentAccountList(header),
    firmClient.getPaymentAccountTypeList(header),
  ])

  // Redacted: no AccountToken, no card numbers, no password hash.
  console.log(JSON.stringify({
    authenticatedAs: auth.email,
    accounts: accounts.map((a) => ({ id: a.paymentAccountId, name: a.accountName, type: a.typeCode, typeDescription: a.typeDescription, last4: a.cardLast4, active: a.active })),
    types,
  }, null, 2))
} catch (error) {
  console.error('RESULT=FAILURE ' + (error?.message || error))
  process.exit(1)
}
