// Tyler EFM FirmService payment-account SOAP client (SERVER ONLY).
// Retrieves the firm's payment accounts and account types using the WCF Basic256
// transport and an optional UserNameHeader for the authenticated user. Read-only:
// no account is created or charged.
import { createTylerStageTransport } from './tylerStageTransport.js'
import { parseTylerPaymentAccountList, parseTylerPaymentAccountTypeList } from './tylerPaymentAccount.js'
import { parseTylerServiceContactList } from './tylerServiceContact.js'

const FIRM_SERVICE_NS = 'urn:tyler:efm:services'
const WCF_ACTION_PREFIX = 'urn:tyler:efm:services/IEfmFirmService/'

function firmServiceBody(operationName) {
  return `<f:${operationName} xmlns:f="${FIRM_SERVICE_NS}"/>`
}

export function createTylerFirmServiceClient({
  http,
  endpoint,
  signingCertificatePem,
  signingPrivateKeyPem,
  environment = 'stage',
} = {}) {
  const transport = createTylerStageTransport({ http, endpoint, signingCertificatePem, signingPrivateKeyPem, environment })

  async function call(operationName, parser, userNameHeader) {
    const responseXml = await transport.postWcfSoap({
      bodyXml: firmServiceBody(operationName),
      soapAction: WCF_ACTION_PREFIX + operationName,
      userNameHeader,
    })
    return parser(responseXml)
  }

  return Object.freeze({
    getPaymentAccountList: (userNameHeader) => call('GetPaymentAccountList', parseTylerPaymentAccountList, userNameHeader),
    getPaymentAccountTypeList: (userNameHeader) => call('GetPaymentAccountTypeList', parseTylerPaymentAccountTypeList, userNameHeader),
    getServiceContactList: (userNameHeader) => call('GetServiceContactList', parseTylerServiceContactList, userNameHeader),
  })
}

