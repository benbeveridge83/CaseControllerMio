// Tyler payment-account response classification regression tests. Synthetic,
// offline fixtures only — no Tyler endpoint, no client data, no secrets.
//
// These encode the SAFE contract for `parseTylerPaymentAccountList` /
// `parseTylerPaymentAccountTypeList`:
//   - a valid empty list is an empty array (never an error);
//   - a SOAP Fault or a non-zero ErrorCode is surfaced as a fault (never silently
//     swallowed as an empty list);
//   - malformed XML and DOCTYPE/ENTITY payloads are rejected.
//
// Tests marked "EXPECTED TO FAIL (BLOCKER)" document a gap in the current parser
// and will stay red until the source is fixed; see the review notes.
import test from 'node:test'
import assert from 'node:assert/strict'
import { parseTylerPaymentAccountList, parseTylerPaymentAccountTypeList } from '../lib/efiling/tylerPaymentAccount.js'

const EMPTY_LIST_XML = '<PaymentAccountListResponse xmlns="urn:tyler:efm:services:schema:PaymentAccountListResponse"></PaymentAccountListResponse>'
const EMPTY_TYPE_XML = '<PaymentAccountTypeListResponse xmlns="urn:tyler:efm:services:schema:PaymentAccountTypeListResponse"></PaymentAccountTypeListResponse>'

// A SOAP Fault returned inside a 200/500 body (Tyler may do either depending on
// the binding). The parser must recognise this as a fault, not "unexpected".
const SOAP_FAULT_XML = `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/">
  <s:Body>
    <s:Fault>
      <faultcode>s:Client</faultcode>
      <faultstring>Authentication failed</faultstring>
    </s:Fault>
  </s:Body>
</s:Envelope>`

// A non-zero ErrorCode wrapped in an otherwise-valid list response. This is the
// dangerous case: today it parses as "no PaymentAccount elements" and returns [],
// which would hide a Tyler failure behind a silent empty list.
const ERRORCODE_LIST_XML = '<PaymentAccountListResponse xmlns="urn:tyler:efm:services:schema:PaymentAccountListResponse"><ErrorCode>1001</ErrorCode><ErrorText>Invalid credentials</ErrorText></PaymentAccountListResponse>'
const ERRORCODE_TYPE_XML = '<PaymentAccountTypeListResponse xmlns="urn:tyler:efm:services:schema:PaymentAccountTypeListResponse"><ErrorCode>1001</ErrorCode><ErrorText>Invalid credentials</ErrorText></PaymentAccountTypeListResponse>'

test('a valid empty payment account list parses to an empty array', () => {
  const accounts = parseTylerPaymentAccountList(EMPTY_LIST_XML)
  assert.ok(Array.isArray(accounts))
  assert.equal(accounts.length, 0)
})

test('a valid empty payment account type list parses to an empty array', () => {
  const types = parseTylerPaymentAccountTypeList(EMPTY_TYPE_XML)
  assert.ok(Array.isArray(types))
  assert.equal(types.length, 0)
})

test('a SOAP Fault is classified as a fault, not misreported as unexpected', () => {
  // EXPECTED TO FAIL (BLOCKER): today throws "Unexpected payment account list response."
  assert.throws(() => parseTylerPaymentAccountList(SOAP_FAULT_XML), /fault/i)
})

test('a non-zero ErrorCode in the account list response is surfaced, not treated as empty', () => {
  // EXPECTED TO FAIL (BLOCKER): today returns [] (swallows the Tyler error).
  assert.throws(() => parseTylerPaymentAccountList(ERRORCODE_LIST_XML), /error|fault|1001/i)
})

test('a non-zero ErrorCode in the account type list response is surfaced', () => {
  // EXPECTED TO FAIL (BLOCKER): today returns [] (swallows the Tyler error).
  assert.throws(() => parseTylerPaymentAccountTypeList(ERRORCODE_TYPE_XML), /error|fault|1001/i)
})

test('malformed XML is rejected', () => {
  assert.throws(() => parseTylerPaymentAccountList('<PaymentAccountListResponse>'), /invalid xml/i)
})

test('DOCTYPE/ENTITY payloads are rejected (XXE guard)', () => {
  const xxe = '<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><PaymentAccountListResponse xmlns="urn:x">&xxe;</PaymentAccountListResponse>'
  assert.throws(() => parseTylerPaymentAccountList(xxe), /invalid tyler payment response payload/i)
})

test('a SOAP Fault containing a sensitive value does not leak it', () => {
  const xml = '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><s:Fault><faultstring>Rejected secret-hash-guid</faultstring></s:Fault></s:Body></s:Envelope>'
  let caught = null
  try { parseTylerPaymentAccountList(xml) } catch (err) { caught = err }
  assert.ok(caught)
  assert.equal(caught.category, 'soap_fault')
  assert.ok(!String(caught.message).includes('secret-hash-guid'))
})

test('a non-zero ErrorCode with a sensitive ErrorText does not leak it', () => {
  const xml = '<PaymentAccountListResponse xmlns="urn:tyler:efm:services:schema:PaymentAccountListResponse"><ErrorCode>1001</ErrorCode><ErrorText>Rejected secret-hash-guid</ErrorText></PaymentAccountListResponse>'
  let caught = null
  try { parseTylerPaymentAccountList(xml) } catch (err) { caught = err }
  assert.ok(caught)
  assert.equal(caught.category, 'tyler_error')
  assert.ok(!String(caught.message).includes('secret-hash-guid'))
})
