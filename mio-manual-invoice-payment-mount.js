function once(source, anchor, replacement, label) {
  if (source.split(anchor).length !== 2) throw new Error('Manual invoice payment anchor changed: ' + label)
  return source.replace(anchor, () => replacement)
}

export function applyManualInvoicePaymentMount(source) {
  let code = "import MioManualInvoicePayment from './MioManualInvoicePayment.jsx'\n" + source
  const start = code.indexOf('  function renderInvoiceDocumentModal() {')
  const end = code.indexOf('  function renderClientFinanceInvoices(', start)
  if (start < 0 || end < 0) throw new Error('Invoice modal source not found')
  let modal = code.slice(start, end)
  const anchor = '        {invoicePaid && !editing && <section'
  modal = once(modal, anchor, `        {!editing && <MioManualInvoicePayment key={invoice.id} invoice={invoice} balance={invoiceBalanceAmount(invoice)} paid={effectivePaid} pendingAmount={pendingAmount} busy={invoiceDocumentBusy} trustRows={mioTrustTransactions} events={mioInvoiceEvents} onRecord={recordManualInvoicePayment}/>}
` + anchor, 'record payment form')
  modal = once(modal, 'Reverse each trust payment below, or void/refund an outside payment in LawPay and then click', 'Reverse a trust payment below. For a LawPay payment, void/refund it in LawPay and then click', 'paid lock guidance')
  modal = once(modal, 'Complete its void/refund with the payment provider, then synchronize this invoice.', 'For LawPay payments, complete any void/refund with the payment provider and synchronize this invoice. Manually recorded receipts are listed above.', 'manual receipt guidance')
  code = code.slice(0, start) + modal + code.slice(end)
  const handler = `  async function recordManualInvoicePayment(draft) {
    if (!session?.user?.id) throw new Error('Sign in before recording a payment.')
    setInvoiceDocumentBusy(true)
    try {
      const { data, error } = await supabase.rpc('mio_record_manual_invoice_payment_v1', {
        p_invoice_id: draft.invoiceId, p_receipt_id: draft.receiptId, p_expected_paid: draft.expectedPaid,
        p_amount: draft.amount, p_method: draft.method, p_payment_date: draft.date,
        p_reference: draft.reference || '', p_note: draft.note || '', p_existing_trust_id: draft.existingTrustId || ''
      })
      if (error) throw new Error(error.message || 'Payment could not be recorded.')
      if (!data?.invoice?.id || !data?.event?.id) throw new Error('Payment response could not be verified. Reopen this invoice before recording another payment.')
      const saved = invoiceFromDatabaseRow(data.invoice)
      setMioInvoices(current => [saved, ...(current || []).filter(row => String(row.id) !== String(saved.id))])
      setSelectedFinanceInvoice(current => String(current?.id || '') === String(saved.id) ? saved : current)
      setMioInvoiceEvents(current => [data.event, ...(current || []).filter(event => String(event.id) !== String(data.event.id))])
      if (Array.isArray(data.trust_rows)) setMioTrustTransactions(data.trust_rows)
    } finally { setInvoiceDocumentBusy(false) }
  }

`
  code = once(code, '  function renderInvoiceDocumentModal() {', handler + '  function renderInvoiceDocumentModal() {', 'save callback')
  return code
}

export default function manualInvoicePaymentMount() {
  return { name: 'mio-manual-invoice-payment', enforce: 'pre', transform(source, id) {
    if (!id.split('?')[0].replaceAll('\\', '/').endsWith('/src/App.jsx')) return null
    return { code: applyManualInvoicePaymentMount(source), map: null }
  }}
}
