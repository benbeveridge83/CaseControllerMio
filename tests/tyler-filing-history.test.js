// Read-only filing-history mapping + cost summarization tests. Pure logic only.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizeCaseNumber,
  matchFilingsToMatters,
  toCents,
  summarizeFilingCosts,
  filingToHistoryRow,
} from '../lib/efiling/tylerFilingHistory.js'

test('normalizeCaseNumber aligns case-number formatting variants', () => {
  assert.equal(normalizeCaseNumber('CV-2012-0144'), 'CV20120144')
  assert.equal(normalizeCaseNumber('cv2012 0144'), 'CV20120144')
  assert.equal(normalizeCaseNumber('  CV20120144  '), 'CV20120144')
  assert.equal(normalizeCaseNumber('2026-00001'), '202600001')
  assert.equal(normalizeCaseNumber(''), '')
})

test('matchFilingsToMatters matches exact case numbers only and never on party names', () => {
  const matters = [
    { id: 'm1', causeNumber: 'CV-2012-0144' },
    { id: 'm2', causeNumber: '2026-00001' },
    { id: 'm3', causeNumber: '' },
  ]
  const filings = [
    { filingId: 'f1', caseNumber: 'CV-2012-0144' },
    { filingId: 'f2', caseNumber: 'cv2012 0144' },
    { filingId: 'f3', caseNumber: 'NO-MATCH-999' },
    { filingId: 'f4', caseNumber: '' },
  ]
  const result = matchFilingsToMatters(filings, matters)
  assert.equal(result[0].matchKind, 'exact')
  assert.equal(result[0].matter.id, 'm1')
  assert.equal(result[1].matchKind, 'exact')
  assert.equal(result[1].matter.id, 'm1')
  assert.equal(result[2].matchKind, 'none')
  assert.equal(result[2].matter, null)
  assert.equal(result[3].matchKind, 'none')
})

test('matchFilingsToMatters flags duplicate case numbers as ambiguous', () => {
  const matters = [
    { id: 'm1', causeNumber: 'CV-1' },
    { id: 'm2', causeNumber: 'CV1' },
  ]
  const result = matchFilingsToMatters([{ filingId: 'f', caseNumber: 'CV-1' }], matters)
  assert.equal(result[0].matchKind, 'ambiguous')
  assert.equal(result[0].matter, null)
  assert.equal(result[0].candidateMatters.length, 2)
})

test('toCents parses UBL amount strings and numbers', () => {
  assert.equal(toCents('35.00'), 3500)
  assert.equal(toCents('29.68'), 2968)
  assert.equal(toCents('6'), 600)
  assert.equal(toCents(10.5), 1050)
  assert.equal(toCents(''), 0)
  assert.equal(toCents('nope'), 0)
})

test('summarizeFilingCosts uses Grand Total as assessed total and keeps paid separate', () => {
  const status = {
    envelopeFees: [
      { reason: 'Convenience Fee', amount: '5.00', chargeIndicator: true },
      { reason: 'Grand Total', amount: '29.68', chargeIndicator: true },
    ],
    filingFees: [{ reason: 'Mail Service Fee', amount: '6', chargeIndicator: true }],
    payment: { transactionAmount: '29.68', transactionId: '2250' },
  }
  const costs = summarizeFilingCosts(status)
  assert.equal(costs.assessedCents, 2968)
  assert.equal(costs.paidCents, 2968)
  assert.equal(costs.paymentRecorded, true)
})

test('summarizeFilingCosts sums charged lines when no Grand Total and treats fees as not-paid without a payment block', () => {
  const status = {
    envelopeFees: [{ reason: 'Convenience Fee', amount: '5.00', chargeIndicator: true }],
    filingFees: [{ reason: 'Court Fee', amount: '10.00', chargeIndicator: false }],
  }
  const costs = summarizeFilingCosts(status)
  assert.equal(costs.assessedCents, 500)
  assert.equal(costs.paidCents, 0)
  assert.equal(costs.paymentRecorded, false)
})

test('filingToHistoryRow merges list + status into one row with costs', () => {
  const filing = { filingId: 'bf19', envelopeId: '16200', caseNumber: 'CV-2012-0144', filingProvider: 'OFS EFSP', sendingMdeLocationId: 'https://x', status: 'accepted' }
  const status = { statusText: 'accepted by court', envelopeFees: [{ reason: 'Grand Total', amount: '12.00', chargeIndicator: true }], documents: [{ fileName: 'stamped.pdf', uri: 'https://d' }] }
  const row = filingToHistoryRow(filing, status)
  assert.equal(row.filingId, 'bf19')
  assert.equal(row.statusText, 'accepted by court')
  assert.equal(row.assessedCents, 1200)
  assert.equal(row.documents[0].fileName, 'stamped.pdf')
})
