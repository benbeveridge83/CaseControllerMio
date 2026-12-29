// Synthetic tests for the pure filing-history mapping module. No network, no
// external dependencies — this file runs with `node --test` with zero installs.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizeCaseNumber,
  matchFilingsToMatters,
  FILING_MATCH_KIND,
  toCents,
  summarizeFilingCosts,
  filingToHistoryRow,
} from '../lib/efiling/tylerFilingHistory.js'

test('normalizeCaseNumber aligns separator/whitespace/case variants', () => {
  assert.equal(normalizeCaseNumber('CV-2012-0144'), 'CV20120144')
  assert.equal(normalizeCaseNumber('cv2012 0144'), 'CV20120144')
  assert.equal(normalizeCaseNumber('CV20120144'), 'CV20120144')
  assert.equal(normalizeCaseNumber(''), '')
})

test('matchFilingsToMatters resolves exact, ambiguous, and none', () => {
  const matters = [
    { id: 'm1', causeNumber: 'CV-2000-10' },
    { id: 'm2', causeNumber: 'cv2000 10' }, // same normalized number -> ambiguous
  ]
  const [a, b] = matchFilingsToMatters(
    [{ caseNumber: 'CV-2000-10' }, { caseNumber: 'CV-9999-99' }],
    matters,
  )
  assert.equal(a.matchKind, FILING_MATCH_KIND.ambiguous)
  assert.equal(a.candidateMatters.length, 2)
  assert.equal(a.matter, null)
  assert.equal(b.matchKind, FILING_MATCH_KIND.none)
  assert.equal(b.candidateMatters.length, 0)
})

test('matchFilingsToMatters assigns a unique case number exactly', () => {
  const matters = [{ id: 'm1', causeNumber: 'CV-2000-10' }]
  const [entry] = matchFilingsToMatters([{ caseNumber: 'CV-2000-10' }], matters)
  assert.equal(entry.matchKind, FILING_MATCH_KIND.exact)
  assert.equal(entry.matter.id, 'm1')
})

test('toCents parses UBL amount strings to integer cents', () => {
  assert.equal(toCents('35.00'), 3500)
  assert.equal(toCents('29.68'), 2968)
  assert.equal(toCents(12), 1200)
  assert.equal(toCents(''), 0)
})

test('summarizeFilingCosts keeps assessed distinct from paid', () => {
  const costs = summarizeFilingCosts({
    envelopeFees: [{ reason: 'Grand Total', amount: '12.00', chargeIndicator: true }],
    payment: { transactionAmount: '12.00', transactionId: 'T-1', orderId: 'O-1' },
  })
  assert.equal(costs.assessedCents, 1200)
  assert.equal(costs.paidCents, 1200)
  assert.equal(costs.paymentRecorded, true)
})

test('summarizeFilingCosts never treats assessed fees as payment', () => {
  const costs = summarizeFilingCosts({
    envelopeFees: [{ reason: 'Filing Fee', amount: '4.00', chargeIndicator: true }],
    payment: null,
  })
  assert.equal(costs.assessedCents, 400)
  assert.equal(costs.paidCents, 0)
  assert.equal(costs.paymentRecorded, false)
})

test('filingToHistoryRow shapes a dashboard row with masked documents', () => {
  const row = filingToHistoryRow(
    { filingId: 'f1', envelopeId: '3121', caseNumber: 'CV-2000-10', filingProvider: 'OFS EFSP Filing Interface', status: 'accepted' },
    { documents: [{ fileName: 'stamped.pdf', uri: 'https://x/stamped.pdf', pageCount: '20' }], payment: null },
  )
  assert.equal(row.filingId, 'f1')
  assert.equal(row.filingProvider, 'OFS EFSP Filing Interface')
  assert.equal(row.documents.length, 1)
  assert.equal(row.documents[0].fileName, 'stamped.pdf')
  assert.equal(row.assessedCents, 0)
})
