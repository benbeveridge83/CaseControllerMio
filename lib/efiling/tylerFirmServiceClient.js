// Tyler EFM FirmService payment-account SOAP client (SERVER ONLY).
// Retrieves the firm's payment accounts and account types using the authenticated
// Stage transport. Non-destructive: no account is created or charged.
import { createTylerStageTransport } from './tylerStageTransport.js'
import { parseTylerPaymentAccountList, parseTylerPaymentAccountTypeList } from './tylerPaymentAccount.js'

const FIRM_SERVICE_NS = 'urn:tyler:efm:services'
const WCF_ACTION_PREFIX = 'urn:tyler:efm:services/IEfmFirmService/'

function firmServiceSoap(operationName) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">
<soap:Body><f:${operationName} xmlns:f="${FIRM_SERVICE_NS}"/></soap:Body></soap:Envelope>`
}

export function createTylerFirmServiceClient({
  http,
  endpoint,
  signingCertificatePem,
  signingPrivateKeyPem,
  trustedResponseCertificatePem,
  approvedCertificateSha256,
  approvedCertificateSha256Allowlist,
  environment = 'stage',
} = {}) {
  const transport = createTylerStageTransport({
    http, endpoint, signingCertificatePem, signingPrivateKeyPem,
    trustedResponseCertificatePem, approvedCertificateSha256, approvedCertificateSha256Allowlist, environment,
  })

  async function call(operationName, parser) {
    const responseXml = await transport.postSignedSoap({
      unsignedXml: firmServiceSoap(operationName),
      soapAction: WCF_ACTION_PREFIX + operationName,
    })
    return parser(responseXml)
  }

  return Object.freeze({
    getPaymentAccountList: () => call('GetPaymentAccountList', parseTylerPaymentAccountList),
    getPaymentAccountTypeList: () => call('GetPaymentAccountTypeList', parseTylerPaymentAccountTypeList),
  })
}
