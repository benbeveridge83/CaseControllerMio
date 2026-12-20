// Read-only mapping of imported Tyler EFM filings onto Mio matters, plus
// cost/fee summarization. This module performs no filing, no e-service, and no
// payment — it only reshapes data returned by the read-only Tyler clients.
//
// Matter matching is deliberately case-number only. It never auto-assigns a
// filing based on party-name similarity, because that can silently attribute a
// filing to the wrong matter. Ambiguous matches (one case number shared by more
// than one matter, or no case number) are surfaced for manual resolution.

// Normalize a case number for comparison: trim, uppercase, drop separators and
// whitespace so "CV-2012-0144", "cv2012 0144", and "CV20120144" all align.
export function normalizeCaseNumber(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
}

export const FILING_MATCH_KIND = Object.freeze({
  exact: 'exact',
  ambiguous: 'ambiguous',
  none: 'none',
})

// Match each imported Tyler filing to zero, one, or several matters by case
// number. Returns one entry per filing with the resolved matter (only when the
// match is unambiguous) and every candidate matter for manual review.
export function matchFilingsToMatters(filings = [], matters = []) {
  const byNumber = new Map()
  for (const matter of matters) {
    const key = normalizeCaseNumber(matter.causeNumber || matter.caseNumber || '')
    if (!key) continue
    const list = byNumber.get(key) || []
    list.push(matter)
    byNumber.set(key, list)
  }
  return filings.map((filing) => {
    const key = normalizeCaseNumber(filing.caseNumber)
    const candidates = key ? (byNumber.get(key) || []) : []
    const matchKind = candidates.length === 1 ? FILING_MATCH_KIND.exact : candidates.length > 1 ? FILING_MATCH_KIND.ambiguous : FILING_MATCH_KIND.none
    return Object.freeze({
      filing,
      matter: matchKind === FILING_MATCH_KIND.exact ? candidates[0] : null,
      matchKind,
      candidateMatters: Object.freeze(candidates),
    })
  })
}

// Parse a monetary string/number to integer cents. Handles the UBL amount
// strings Tyler returns (e.g. "35.00", "29.68").
export function toCents(amount) {
  if (typeof amount === 'number') return Number.isFinite(amount) ? Math.round(amount * 100) : 0
  const cleaned = String(amount || '').replace(/[^0-9.-]/g, '')
  const n = Number.parseFloat(cleaned)
  return Number.isFinite(n) ? Math.round(n * 100) : 0
}

// Summarize a filing's costs, keeping "assessed" and "actually paid" distinct.
// GetFilingStatus reports fees that were ASSESSED; the Payment block is the only
// signal of a COMPLETED charge. A filing-status fee is never treated as proof of
// payment. If Tyler reports a "Grand Total" line, that is the assessed total
// (avoids double counting sub-fees); otherwise the charged line items are summed.
export function summarizeFilingCosts(status = {}) {
  const envelopeFees = Array.isArray(status.envelopeFees) ? status.envelopeFees : []
  const filingFees = Array.isArray(status.filingFees) ? status.filingFees : []
  const allFees = [...envelopeFees, ...filingFees]
  const grandTotal = allFees.find((f) => /grand total/i.test(String(f.reason || '')))
  const assessedCents = grandTotal
    ? toCents(grandTotal.amount)
    : allFees.filter((f) => f.chargeIndicator === true).reduce((sum, f) => sum + toCents(f.amount), 0)
  const payment = status.payment || null
  const paidCents = toCents(payment?.transactionAmount)
  return Object.freeze({
    assessedCents,
    paidCents,
    paymentRecorded: Boolean(payment && (payment.transactionId || payment.orderId)),
    feeLines: Object.freeze(allFees.map((f) => Object.freeze({
      reason: f.reason || '',
      amount: f.amount || '',
      currency: f.currency || 'USD',
      charged: f.chargeIndicator === true,
    }))),
  })
}

// Combine a filing-list row with its (optional) filing-status detail into a
// single dashboard row. Passing status is optional; cost fields default to empty.
export function filingToHistoryRow(filing = {}, status = null) {
  const costs = summarizeFilingCosts(status || {})
  return Object.freeze({
    filingId: filing.filingId || '',
    envelopeId: filing.envelopeId || '',
    caseNumber: filing.caseNumber || '',
    caseTrackingId: filing.caseTrackingId || '',
    caseTitle: filing.caseTitle || (status?.caseTitle || ''),
    court: filing.court || (status?.court || ''),
    filingDescription: filing.filingDescription || '',
    filerName: filing.filerName || (status?.filerName || ''),
    filerFirm: status?.filerFirm || '',
    filingProvider: filing.filingProvider || '',
    sendingMdeLocationId: filing.sendingMdeLocationId || '',
    filedDate: filing.filedDate || (status?.submittedDate || ''),
    status: filing.status || (status?.status || ''),
    statusText: status?.statusText || '',
    docketDate: status?.docketDate || '',
    acceptDate: status?.acceptDate || '',
    assessedCents: costs.assessedCents,
    paidCents: costs.paidCents,
    paymentRecorded: costs.paymentRecorded,
    feeLines: costs.feeLines,
    documents: Object.freeze((status?.documents || []).map((d) => Object.freeze({ fileName: d.fileName || '', uri: d.uri || '', pageCount: d.pageCount || '' }))),
    serviceRecipients: Object.freeze(status?.serviceRecipients || []),
  })
}
