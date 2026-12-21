import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { MANUAL_PAYMENT_METHODS, localPaymentDate, manualPaymentCents, validateManualPayment, eligibleExistingTrustReceipts, manualPaymentEvents } from '../src/manualInvoicePayment.js'
import { applyManualInvoicePaymentMount } from '../mio-manual-invoice-payment-mount.js'

test('payment method choices and cents validation', () => {
  assert.deepEqual(Object.keys(MANUAL_PAYMENT_METHODS), ['cash','check','bank_deposit','bank_transfer','other'])
  assert.equal(manualPaymentCents('3500.00'), 350000)
  for (const invalid of ['', '0', '-1', '2.001', 'NaN', '1e3', 'Infinity']) assert.equal(manualPaymentCents(invalid), null)
  const base = { amount: '100.50', method: 'check', date: '2026-12-20', today: '2026-12-21', balance: 3500 }
  assert.equal(validateManualPayment(base), '')
  assert.match(validateManualPayment({ ...base, amount: '3500.01' }), /exceeds/)
  assert.match(validateManualPayment({ ...base, date: '2026-12-22' }), /future/)
  assert.match(validateManualPayment({ ...base, method: '' }), /method/)
  assert.equal(localPaymentDate(new Date('2026-12-21T02:00:00Z')), '2026-12-20')
})

test('trust receipt linkage only lists unlinked manual receipts for this matter', () => {
  const row = { id: 'a', matter_id: 'm', direction: 'in', source: 'Mio manual trust entry', transaction_type: 'cash', amount: 50 }
  const other = { ...row, id: 'b', matter_id: 'other' }
  const linked = { ...row, id: 'c' }
  const provider = { ...row, id: 'd', lawpay_transaction_id: 'payment' }
  assert.deepEqual(eligibleExistingTrustReceipts([row, other, linked, provider], [{ event_type: 'outside_payment_recorded', details: { ledger_record_id: 'c' } }], 'm'), [row])
  assert.equal(manualPaymentEvents([{ id: 'e', invoice_id: 'i', event_type: 'outside_payment_recorded', details: { source: 'mio_manual_invoice_payment_v1' } }], 'i').length, 1)
})

test('mount inserts the record payment form and atomic callback in invoice modal', () => {
  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')
  const transformed = applyManualInvoicePaymentMount(app)
  assert.match(transformed, /<MioManualInvoicePayment key=\{invoice.id\}/)
  assert.match(transformed, /rpc\('mio_record_manual_invoice_payment_v1'/)
  assert.match(transformed, /setSelectedFinanceInvoice\(current => String\(current\?\.id/)
  assert.match(transformed, /setMioTrustTransactions\(data.trust_rows\)/)
  assert.equal((transformed.match(/function recordManualInvoicePayment\(/g)||[]).length, 1)
})
