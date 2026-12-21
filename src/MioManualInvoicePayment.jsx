import React, { useRef, useState } from 'react'
import { MANUAL_PAYMENT_METHODS, validateManualPayment, localPaymentDate, eligibleExistingTrustReceipts, manualPaymentEvents } from './manualInvoicePayment.js'

const money = amount => Number(amount || 0).toLocaleString('en-US', { style: 'currency', currency: 'USD' })

export default function MioManualInvoicePayment({ invoice, balance, paid, pendingAmount, busy, trustRows, events, onRecord }) {
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [receiptId, setReceiptId] = useState('')
  const [draft, setDraft] = useState({})
  const writing = useRef(false)
  const trust = invoice.invoice_type === 'trust_request'
  const canRecord = invoice.status === 'outstanding' && balance > 0.005
  const receipts = trust ? eligibleExistingTrustReceipts(trustRows, events, invoice.matter_id) : []
  const history = manualPaymentEvents(events, invoice.id)
  const set = (field, value) => { setDraft(old => ({ ...old, [field]: value })); setError('') }
  function start() {
    setDraft({ amount: Number(balance).toFixed(2), method: '', date: localPaymentDate(), reference: '', note: '', existingTrustId: '' })
    setReceiptId(crypto.randomUUID()); setError(''); setOpen(true)
  }
  function selectExisting(id) {
    const receipt = receipts.find(r => String(r.id) === id)
    if (!receipt) { set('existingTrustId', ''); return }
    setDraft(old => ({ ...old, existingTrustId: id, amount: Number(receipt.amount).toFixed(2), date: receipt.date,
      method: receipt.transaction_type === 'adjustment' ? 'bank_deposit' : receipt.transaction_type,
      reference: receipt.reference || '' }))
    setError('')
  }
  async function submit(event) {
    event.preventDefault()
    if (writing.current || busy) return
    const invalid = validateManualPayment({ ...draft, balance })
    if (invalid) { setError(invalid); return }
    const label = MANUAL_PAYMENT_METHODS[draft.method]
    if (!window.confirm('Record ' + money(draft.amount) + ' received by ' + label + ' for ' + invoice.invoice_number
      + ' into ' + (trust ? 'trust' : 'operating') + '? This records an existing receipt; no payment is collected.')) return
    writing.current = true; setSaving(true); setError('')
    try {
      await onRecord({ ...draft, amount: Number(draft.amount), invoiceId: invoice.id, receiptId, expectedPaid: paid })
      setOpen(false)
    } catch (err) {
      setError(err?.message || 'Payment could not be verified. Retry with the same receipt or reopen the invoice to check its status.')
    } finally { writing.current = false; setSaving(false) }
  }
  const disabled = busy || saving
  return <section style={{ margin: '12px 0' }} aria-label="Direct invoice payments">
    {canRecord && !open && <button type="button" className="btnPrimary" disabled={disabled} onClick={start}>Record payment</button>}
    {open && <form onSubmit={submit} style={{ padding: 14, border: '1px solid #93c5fd', borderRadius: 10, background: '#eff6ff', display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <h3 style={{ margin: 0 }}>Record payment · {invoice.invoice_number}</h3>
        <button type="button" disabled={disabled} onClick={() => { setOpen(false); setError('') }}>Cancel</button>
      </div>
      <div>Remaining balance: <strong>{money(balance)}</strong> · Receiving account: <strong>{trust ? 'Trust / IOLTA' : 'Operating'}</strong></div>
      {pendingAmount > 0.005 && <div role="alert" style={{ color: '#92400e' }}>There is {money(pendingAmount)} pending through LawPay. Only record a different, already received payment.</div>}
      {invoice.payment_url && <div className="hint">An existing LawPay link is not canceled by this action. Make sure you are recording a payment that has not already been collected through LawPay.</div>}
      {trust && <label style={{ display: 'grid', gap: 4 }}>Trust receipt
        <select value={draft.existingTrustId || ''} disabled={disabled} onChange={e => selectExisting(e.target.value)}>
          <option value="">Record a new trust deposit</option>
          {receipts.map(r => <option key={r.id} value={String(r.id)}>{r.date} · {money(r.amount)} · {r.reference || r.memo || r.transaction_type}</option>)}
        </select>
        <span className="hint">If already recorded in Accounting, select that deposit to avoid counting it twice.</span>
      </label>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: 10 }}>
        <label>Amount paid<input aria-label="Amount paid" type="number" min="0.01" max={Number(balance).toFixed(2)} step="0.01" required value={draft.amount || ''} disabled={disabled || !!draft.existingTrustId} onChange={e => set('amount', e.target.value)} /></label>
        <label>Payment method<select required value={draft.method || ''} disabled={disabled} onChange={e => set('method', e.target.value)}>
          <option value="">Choose method…</option>
          {Object.entries(MANUAL_PAYMENT_METHODS).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
        </select></label>
        <label>Payment date<input type="date" required max={localPaymentDate()} value={draft.date || ''} disabled={disabled || !!draft.existingTrustId} onChange={e => set('date', e.target.value)} /></label>
        <label>Reference (optional)<input maxLength={500} placeholder="Check # / deposit reference" value={draft.reference || ''} disabled={disabled} onChange={e => set('reference', e.target.value)} /></label>
      </div>
      <label>Note (optional)<textarea maxLength={2000} rows={2} value={draft.note || ''} disabled={disabled} onChange={e => set('note', e.target.value)} /></label>
      {error && <div role="alert" style={{ color: '#991b1b' }}>{error}</div>}
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}><button type="submit" className="btnPrimary" disabled={disabled}>{saving ? 'Recording…' : 'Save payment'}</button><span className="hint">Records an existing payment. Does not collect or transfer money.</span></div>
    </form>}
    {!!history.length && <div style={{ marginTop: 10, padding: 10, border: '1px solid #bbf7d0', background: '#f0fdf4', borderRadius: 8 }}>
      <strong>Recorded direct payments</strong>
      {history.map(e => <div key={e.id} style={{ padding: '6px 0' }}>{e.details.payment_date} · {money(e.amount)} · {MANUAL_PAYMENT_METHODS[e.details.payment_method] || e.details.payment_method} · {e.details.receiving_account === 'trust' ? 'Trust' : 'Operating'}{e.details.reference ? ' · ' + e.details.reference : ''}{e.details.note ? ' · ' + e.details.note : ''}</div>)}
    </div>}
  </section>
}
