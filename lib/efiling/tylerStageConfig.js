// Tyler Stage credential/config loader (SERVER ONLY).
// Reads the Stage endpoints, signing keys, and TOGA payment mapping from the
// environment. The returned object carries the actual credential values so the
// transport can use them, but callers must never log `*Pem` or `*Key` fields.
export function readTylerStageConfig(env = process.env) {
  const filingEndpoint = String(env.TYLER_EFM_STAGE_FILING_ENDPOINT || '').trim()
  const firmServiceEndpoint = String(env.TYLER_EFM_STAGE_FIRM_SERVICE_ENDPOINT || '').trim()
  const signingCertificatePem = env.TYLER_EFM_STAGE_SIGNING_CERT || ''
  const signingPrivateKeyPem = env.TYLER_EFM_STAGE_SIGNING_PRIVATE_KEY || ''
  const trustedResponseCertificatePem = env.TYLER_EFM_STAGE_TRUSTED_RESPONSE_CERT || ''
  const sendingMdeLocationId = String(env.TYLER_EFM_STAGE_SENDING_MDE_LOCATION_ID || '').trim()
  return Object.freeze({
    filingEndpoint,
    firmServiceEndpoint,
    signingCertificatePem,
    signingPrivateKeyPem,
    trustedResponseCertificatePem,
    sendingMdeLocationId,
    configured: Boolean(
      filingEndpoint && firmServiceEndpoint &&
      signingCertificatePem.includes('BEGIN CERTIFICATE') &&
      signingPrivateKeyPem.includes('PRIVATE KEY') &&
      trustedResponseCertificatePem.includes('BEGIN CERTIFICATE'),
    ),
  })
}
