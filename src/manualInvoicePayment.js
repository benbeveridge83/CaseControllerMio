export const MANUAL_PAYMENT_METHODS = Object.freeze({
  cash: 'Cash', check: 'Check', bank_deposit: 'Deposit to bank',
  bank_transfer: 'Bank transfer / ACH', other: 'Other'
})

export function manualPaymentCents(amount) {
  const raw = String(amount ?? '').trim()
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) return null
  const cents = Math.round(Number(raw) * 100)
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null
}

export function localPaymentDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(now)
  const field = type => parts.find(part => part.type === type).value
  return field('year') + '-' + field('month') + '-' + field('day')
}

export function validateManualPayment({ amount, method, date, balance, today = localPaymentDate() }) {
  const cents = manualPaymentCents(amount)
  if (cents === null) return 'Enter a positive amount with no more than two decimal places.'
  if (cents > Math.round(Number(balance) * 100)) return 'Payment exceeds the remaining invoice balance.'
  if (!Object.hasOwn(MANUAL_PAYMENT_METHODS, method)) return 'Select a payment method.'
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) return 'Enter the actual payment date (not a future date).'
  return ''
}

export function eligibleExistingTrustReceipts(rows = [], events = [], matterId) {
  const linked = new Set(events.filter(e => e.event_type === 'outside_payment_recorded').map(e => String(e.details?.ledger_record_id || '')))
  return rows.filter(r => r.source === 'Mio manual trust entry' && r.direction === 'in'
    && String(r.matter_id) === String(matterId) && !r.invoice_id && !r.lawpay_transaction_id
    && ['cash', 'check', 'adjustment'].includes(r.transaction_type)
    && !linked.has(String(r.id)) && Number(r.amount) > 0)
}

export function manualPaymentEvents(events = [], invoiceId) {
  return events.filter(e => String(e.invoice_id) === String(invoiceId)
    && e.event_type === 'outside_payment_recorded' && e.details?.source === 'mio_manual_invoice_payment_v1')
    .sort((a,b) => String(b.occurred_at).localeCompare(String(a.occurred_at)))
}
