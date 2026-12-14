// Tyler EFM payment account mapping + response parsers (SERVER ONLY).
// Payment account type codes and their PaymentMeansCode mapping are derived from
// the EFM v2026.2.2 EFMFirmService schema and the Admin sample messages. No
// charge is ever initiated by this module; it only reads account metadata.
import { DOMParser } from '@xmldom/xmldom'

// Real PaymentAccountTypeCode attribute values observed in Tyler's sample
// PaymentAccountTypeListResponse. NOTE: these are NOT the PaymentMeansCode in a
// FilingMessage's PaymentMessage — Tyler's ReviewFiling sample leaves
// PaymentMeansCode empty and pairs it with the account's PaymentID (GUID).
export const TYLER_PAYMENT_ACCOUNT_TYPE_DESCRIPTIONS = Object.freeze({
  CC: 'Credit Card',
  WV: 'Waiver',
  BankAccount: 'eCheck (ACH)',
  DD: 'Draw Down',
  Cash: 'Cash / Pay at the Court',
})

export function paymentAccountTypeDescription(typeCode) {
  return TYLER_PAYMENT_ACCOUNT_TYPE_DESCRIPTIONS[String(typeCode || '')] || ''
}

function byLocalName(node, localName) {
  return Array.from(node?.childNodes || []).find((n) => n.nodeType === 1 && n.localName === localName) || null
}
function text(node) { return String(node?.textContent || '').trim() }
function attr(node, name) { return String(node?.getAttribute?.(name) || '').trim() }

function parseXml(xml) {
  if (typeof xml !== 'string' || !xml.trim() || Buffer.byteLength(xml, 'utf8') > 8 * 1024 * 1024 || /<!DOCTYPE|<!ENTITY/i.test(xml))
    throw new Error('Invalid Tyler payment response payload.')
  const doc = new DOMParser({ onError(level, msg) { if (level !== 'warning') throw new Error('Invalid XML: ' + msg) } }).parseFromString(xml, 'application/xml')
  if (!doc?.documentElement || doc.documentElement.localName === 'parsererror') throw new Error('Invalid XML.')
  return doc
}

export function parseTylerPaymentAccountList(xml) {
  const doc = parseXml(xml)
  const root = Array.from(doc.getElementsByTagName('*')).find((n) => n.localName === 'PaymentAccountListResponse')
  if (!root) throw new Error('Unexpected payment account list response.')
  const accounts = Array.from(root.getElementsByTagName('*'))
    .filter((n) => n.localName === 'PaymentAccount')
    .map((el) => Object.freeze({
      paymentAccountId: attr(el, 'PaymentAccountID'),
      firmId: attr(el, 'FirmID'),
      typeCode: attr(el, 'PaymentAccountTypeCode'),
      accountName: text(byLocalName(el, 'AccountName')),
      typeCodeId: text(byLocalName(el, 'PaymentAccountTypeCodeId')),
      cardType: text(byLocalName(el, 'CardType')),
      cardLast4: text(byLocalName(el, 'CardLast4')),
      active: text(byLocalName(el, 'Active')),
      availableAtAllLocations: text(byLocalName(el, 'IsAvailableAtAllLocations')),
      typeDescription: paymentAccountTypeDescription(attr(el, 'PaymentAccountTypeCode')),
    }))
  return Object.freeze(accounts)
}

export function parseTylerPaymentAccountTypeList(xml) {
  const doc = parseXml(xml)
  const root = Array.from(doc.getElementsByTagName('*')).find((n) => n.localName === 'PaymentAccountTypeListResponse')
  if (!root) throw new Error('Unexpected payment account type list response.')
  const types = Array.from(root.getElementsByTagName('*'))
    .filter((n) => n.localName === 'PaymentAccountType')
    .map((el) => Object.freeze({
      codeId: text(byLocalName(el, 'CodeId')),
      code: text(byLocalName(el, 'Code')),
      description: text(byLocalName(el, 'Description')),
    }))
  return Object.freeze(types)
}
