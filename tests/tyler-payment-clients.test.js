// Tyler EFM payment-account + fee-calculation client tests. Synthetic fixtures
// and ephemeral self-signed identities only; no Tyler endpoint or client data.
import test from 'node:test'
import assert from 'node:assert/strict'
import { paymentAccountTypeDescription, parseTylerPaymentAccountList, parseTylerPaymentAccountTypeList } from '../lib/efiling/tylerPaymentAccount.js'
import { parseTylerServiceContactList } from '../lib/efiling/tylerServiceContact.js'
import { createTylerFirmServiceClient } from '../lib/efiling/tylerFirmServiceClient.js'
import { buildGetFeesCalculationSoap, parseTylerFeesCalculationResponse, createTylerFeesClient } from '../lib/efiling/tylerFeesClient.js'
import { signTylerSoapEnvelope } from '../lib/efiling/tylerXmlDsig.js'
import { makeSyntheticIdentity } from './helpers/syntheticIdentity.js'

const identity = makeSyntheticIdentity()
const SOAP = 'http://schemas.xmlsoap.org/soap/envelope/'
const WSSE = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd'
const WSU = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd'

const ACCOUNT_LIST_XML = `<PaymentAccountListResponse xmlns="urn:tyler:efm:services:schema:PaymentAccountListResponse">
  <PaymentAccount PaymentAccountID="acct-cc" PaymentAccountTypeCode="CC"><AccountName>Test CC</AccountName><PaymentAccountTypeCodeId>100</PaymentAccountTypeCodeId><CardType>VISA</CardType><CardLast4>1234</CardLast4><Active>true</Active><IsAvailableAtAllLocations>true</IsAvailableAtAllLocations></PaymentAccount>
  <PaymentAccount PaymentAccountID="acct-dd" PaymentAccountTypeCode="DD"><AccountName>Draw Down</AccountName><Active>true</Active></PaymentAccount>
  <PaymentAccount PaymentAccountID="acct-wv" PaymentAccountTypeCode="WV"><AccountName>Waiver</AccountName><Active>true</Active></PaymentAccount>
</PaymentAccountListResponse>`

const ACCOUNT_TYPE_XML = `<PaymentAccountTypeListResponse xmlns="urn:tyler:efm:services:schema:PaymentAccountTypeListResponse">
  <PaymentAccountType><CodeId>-135</CodeId><Code>CC</Code><Description>Credit Card</Description></PaymentAccountType>
  <PaymentAccountType><CodeId>-136</CodeId><Code>DD</Code><Description>Draw Down</Description></PaymentAccountType>
</PaymentAccountTypeListResponse>`

const SERVICE_CONTACT_LIST_XML = `<ServiceContactListResponse xmlns="urn:tyler:efm:services:schema:ServiceContactListResponse" xmlns:common="urn:tyler:efm:services:schema:Common">
  <ServiceContact ServiceContactID="b05fbe79-5de0-4d9c-9d8b-d30e59f5cf9a" FirmID="1d343764-75b2-4755-a048-851d40524679">
    <common:FirstName>John</common:FirstName>
    <common:LastName>Doe</common:LastName>
    <common:Email>john.doe@tylertech.com</common:Email>
    <common:Address><AddressLine1>5101 Tennyson Pkwy</AddressLine1><City>Plano</City><State>TX</State><ZipCode>75024</ZipCode></common:Address>
    <common:IsPublic>false</common:IsPublic>
    <common:IsInFirmMasterList>true</common:IsInFirmMasterList>
  </ServiceContact>
  <ServiceContact ServiceContactID="c1e72d6f-e6f1-4836-ba77-1c2ffc20441c" FirmID="1d343764-75b2-4755-a048-851d40524679">
    <common:FirstName>Mark</common:FirstName>
    <common:LastName>Smith</common:LastName>
    <common:Email>mts@hotmail.com</common:Email>
    <common:IsInFirmMasterList>false</common:IsInFirmMasterList>
  </ServiceContact>
</ServiceContactListResponse>`

const FEES_RESPONSE_XML = `<GetFeesCalculationResponseMessage>
  <MessageStatus><MessageStatusCode>Success</MessageStatusCode></MessageStatus>
  <AllowanceCharge><AllowanceChargeReason>Filing Fee</AllowanceChargeReason><Amount currencyID="USD">4.00</Amount></AllowanceCharge>
  <AllowanceCharge><AllowanceChargeReason>Convenience Fee</AllowanceChargeReason><Amount currencyID="USD">2.00</Amount></AllowanceCharge>
  <FeesCalculationAmount><Amount>6.00</Amount></FeesCalculationAmount>
</GetFeesCalculationResponseMessage>`

function signedSoapResponse(innerBodyXml) {
  const created = new Date().toISOString()
  const expires = new Date(Date.now() + 5 * 60000).toISOString()
  const unsigned = `<?xml version="1.0" encoding="UTF-8"?>
<s:Envelope xmlns:s="${SOAP}" xmlns:wsu="${WSU}" xmlns:wsse="${WSSE}">
<s:Header><wsse:Security><wsu:Timestamp wsu:Id="Timestamp-1"><wsu:Created>${created}</wsu:Created><wsu:Expires>${expires}</wsu:Expires></wsu:Timestamp></wsse:Security></s:Header>
<s:Body wsu:Id="Body-1">${innerBodyXml}</s:Body></s:Envelope>`
  return signTylerSoapEnvelope({ xml: unsigned, privateKeyPem: identity.privateKeyPem, certificatePem: identity.certificatePem }).xml
}

function firmClient(http) {
  return createTylerFirmServiceClient({
    http, endpoint: 'https://stage.example.test/firm',
    signingCertificatePem: identity.certificatePem,
    signingPrivateKeyPem: identity.privateKeyPem,
    trustedResponseCertificatePem: identity.certificatePem,
    environment: 'stage',
  })
}

test('paymentAccountTypeDescription maps the documented account type codes', () => {
  assert.equal(paymentAccountTypeDescription('CC'), 'Credit Card')
  assert.equal(paymentAccountTypeDescription('WV'), 'Waiver')
  assert.equal(paymentAccountTypeDescription('BankAccount'), 'eCheck (ACH)')
  assert.equal(paymentAccountTypeDescription('DD'), 'Draw Down')
  assert.equal(paymentAccountTypeDescription('Unknown'), '')
})

test('parseTylerPaymentAccountList extracts accounts and type codes', () => {
  const accounts = parseTylerPaymentAccountList(ACCOUNT_LIST_XML)
  assert.equal(accounts.length, 3)
  assert.equal(accounts[0].paymentAccountId, 'acct-cc')
  assert.equal(accounts[0].typeCode, 'CC')
  assert.equal(accounts[0].typeDescription, 'Credit Card')
  assert.equal(accounts[0].cardLast4, '1234')
  assert.equal(accounts[1].typeDescription, 'Draw Down')
  assert.equal(accounts[2].typeDescription, 'Waiver')
})

test('parseTylerPaymentAccountTypeList extracts code/description pairs', () => {
  const types = parseTylerPaymentAccountTypeList(ACCOUNT_TYPE_XML)
  assert.equal(types.length, 2)
  assert.equal(types[0].code, 'CC')
  assert.equal(types[0].description, 'Credit Card')
})

test('parseTylerFeesCalculationResponse sums the allowance charges', () => {
  const result = parseTylerFeesCalculationResponse(FEES_RESPONSE_XML)
  assert.equal(result.totalAmountCents, 600)
  assert.equal(result.charges.length, 2)
  assert.equal(result.charges[0].amountCents, 400)
})

test('buildGetFeesCalculationSoap wraps a FilingMessage with the required identifiers', () => {
  const xml = buildGetFeesCalculationSoap({ messageId: 'msg-1', courtId: 'harris:dc', filingMessageXml: '<filing:FilingMessage xmlns:filing="x"/>' })
  assert.match(xml, /GetFeesCalculationRequest/)
  assert.match(xml, /GetFeesCalculationRequestMessage/)
  assert.match(xml, /msg-1/)
  assert.match(xml, /harris:dc/)
})

test('getPaymentAccountList signs, posts, verifies and parses', async () => {
  const calls = []
  const http = async (url, options) => {
    calls.push({ url, options })
    return { ok: true, status: 200, text: async () => signedSoapResponse(ACCOUNT_LIST_XML) }
  }
  const accounts = await firmClient(http).getPaymentAccountList()
  assert.equal(accounts.length, 3)
  assert.equal(accounts[0].paymentAccountId, 'acct-cc')
  assert.equal(calls[0].options.headers.SOAPAction, 'urn:tyler:efm:services/IEfmFirmService/GetPaymentAccountList')
})

test('getFeesCalculation signs, posts, verifies and parses the quote', async () => {
  const http = async () => ({ ok: true, status: 200, text: async () => signedSoapResponse(FEES_RESPONSE_XML) })
  const client = createTylerFeesClient({
    http, endpoint: 'https://stage.example.test/filing',
    signingCertificatePem: identity.certificatePem,
    signingPrivateKeyPem: identity.privateKeyPem,
    trustedResponseCertificatePem: identity.certificatePem,
    environment: 'stage',
  })
  const result = await client.getFeesCalculation({ messageId: 'msg-1', courtId: 'harris:dc', filingMessageXml: '<filing:FilingMessage xmlns:filing="x"/>' })
  assert.equal(result.totalAmountCents, 600)
})

test('firm service client fails closed when unconfigured', async () => {
  const client = createTylerFirmServiceClient({})
  await assert.rejects(() => client.getPaymentAccountList(), /endpoint/)
})


test('parseTylerServiceContactList extracts firm service contacts', () => {
  const contacts = parseTylerServiceContactList(SERVICE_CONTACT_LIST_XML)
  assert.equal(contacts.length, 2)
  assert.equal(contacts[0].serviceContactId, 'b05fbe79-5de0-4d9c-9d8b-d30e59f5cf9a')
  assert.equal(contacts[0].name, 'John Doe')
  assert.equal(contacts[0].email, 'john.doe@tylertech.com')
  assert.equal(contacts[0].isInFirmMasterList, 'true')
  assert.match(contacts[0].address, /5101 Tennyson Pkwy/)
  assert.equal(contacts[1].name, 'Mark Smith')
})

test('getServiceContactList signs, posts, verifies and parses', async () => {
  const calls = []
  const http = async (url, options) => {
    calls.push({ url, options })
    return { ok: true, status: 200, headers: { get: () => 'text/xml' }, text: async () => SERVICE_CONTACT_LIST_XML }
  }
  const contacts = await firmClient(http).getServiceContactList()
  assert.equal(contacts.length, 2)
  assert.equal(contacts[0].serviceContactId, 'b05fbe79-5de0-4d9c-9d8b-d30e59f5cf9a')
  assert.equal(calls[0].options.headers.SOAPAction, 'urn:tyler:efm:services/IEfmFirmService/GetServiceContactList')
})

