import test from 'node:test'
import assert from 'node:assert/strict'
import { triageMatter, triageRows, triageChartPeriod, sortTriageRows } from '../src/mioWithdrawalTriage.js'

const now = Date.parse('2026-11-29T12:00:00Z')
const base = { matter_id: 'one', client: 'A', trust: 395.83, minimum: 2000, initial_retainer: 3500,
  requests: [{ id: 'invoice-1', type: 'trust_request', total: 3104.17, paid: 0, balance: 3104.17, sent_dates: ['2026-11-01T12:00:00Z', '2026-11-28T12:00:00Z'] }],
  points: [{ date: '2026-10-01T12:00:00Z', balance: 3500, graph_event_kind: 'opening' }, { date: '2026-11-15T12:00:00Z', balance: 395.83, graph_event_kind: 'trust_transaction', graph_event_direction: 'out', graph_event_amount: 3104.17 }] }

test('oldest still-unpaid request determines review age, even after a resend', () => {
  const result = triageMatter(base, now)
  assert.equal(result.stage, 'Review for withdrawal')
  assert.equal(result.days, 28)
  assert.equal(result.markers.length, 2)
  assert.equal(result.outstanding, 3104.17)
  assert.equal(result.open[0].ageDays, 28)
  assert.equal(result.open[0].firstSent, '2026-11-01T12:00:00Z')
  assert.equal(result.ceiling, 3500)
  assert.equal(result.payments.length, 0)
})

test('paid invoice is excluded from open aging and no email send is inferred', () => {
  const result = triageMatter({ ...base, requests: [{ ...base.requests[0], balance: 0, paid: 3104.17 }] }, now)
  assert.equal(result.stage, 'No open sent request')
  assert.equal(result.markers.length, 2)
  assert.equal(result.outstanding, 0)
  assert.equal(triageMatter({ ...base, requests: [] }, now).markers.length, 0)
})

test('only an incoming recorded trust ledger transaction appears as a trust payment', () => {
  const result = triageMatter({ ...base, points: [...base.points,
    { date: '2026-11-20T12:00:00Z', balance: 445.83, graph_event_kind: 'trust_transaction', graph_event_direction: 'in', graph_event_amount: 50 },
    { date: '2026-11-21T12:00:00Z', balance: 445.83, graph_event_kind: 'opening', graph_event_direction: 'in', graph_event_amount: 100 }] }, now)
  assert.equal(result.payments.length, 1)
  assert.equal(result.payments[0].graph_event_amount, 50)
})

test('recent request stays below older unpaid requests in the triage order', () => {
  const recent = { ...base, matter_id: 'two', client: 'B', requests: [{ ...base.requests[0], sent_dates: ['2026-11-28T12:00:00Z'] }] }
  assert.deepEqual(triageRows([recent, base], now).map(row => row.matter_id), ['one', 'two'])
})

test('recent chart starts at the last known balance and hides older event markers', () => {
  const result = triageMatter({ ...base, points: [...base.points,
    { date: '2026-11-27T12:00:00Z', balance: 445.83, graph_event_kind: 'trust_transaction', graph_event_direction: 'in', graph_event_amount: 50 }] }, now)
  const chart = triageChartPeriod(result, 7, now)
  assert.equal(chart.points[0].period_start, true)
  assert.equal(chart.points[0].balance, 395.83)
  assert.equal(chart.points[1].balance, 445.83)
  assert.equal(chart.markers.length, 1)
  assert.equal(chart.payments.length, 1)
  assert.equal(triageChartPeriod(result, 'all', now).markers.length, 2)
})

test('current trust sorts in both numeric directions after filtering', () => {
  const rows = [{ client: 'Mid', trust: 500 }, { client: 'Low', trust: 0 }, { client: 'High', trust: 3500 }]
  assert.deepEqual(sortTriageRows(rows, 'trust_ascending').map(row => row.client), ['Low', 'Mid', 'High'])
  assert.deepEqual(sortTriageRows(rows, 'trust_descending').map(row => row.client), ['High', 'Mid', 'Low'])
  assert.deepEqual(sortTriageRows(rows).map(row => row.client), ['Mid', 'Low', 'High'])
})

test('partially paid sent invoice becomes a review cue on the chosen day', () => {
  const row = { ...base, requests: [{ ...base.requests[0], balance: 250, paid: 2854.17, sent_dates: ['2026-11-22T12:00:00Z'] }] }
  assert.equal(triageMatter(row, now, 7).stage, 'Review for withdrawal')
  assert.equal(triageMatter(row, now, 8).stage, 'Recently requested')
  assert.equal(triageMatter(row, now, 7).outstanding, 250)
})

test('unpaid sent balance sorting sums outstanding invoices per matter', () => {
  const rows = [{ client: 'Two invoices', outstanding: 3500, days: 10 }, { client: 'One invoice', outstanding: 4000, days: 8 }]
  assert.deepEqual(sortTriageRows(rows, 'unpaid_descending').map(row => row.client), ['One invoice', 'Two invoices'])
  assert.deepEqual(sortTriageRows(rows, 'unpaid_ascending').map(row => row.client), ['Two invoices', 'One invoice'])
})

test('each unpaid invoice retains its own age, partial payment, and display order', () => {
  const row = { ...base, requests: [
    { id: 'newer', number: 'W-2', type: 'work', total: 800, paid: 250, balance: 550, sent_dates: ['2026-11-25T12:00:00Z'] },
    { id: 'older', number: 'T-1', type: 'trust_request', total: 3500, paid: 500, balance: 3000, sent_dates: ['2026-11-08T12:00:00Z', '2026-11-28T12:00:00Z'] }
  ] }
  const result = triageMatter(row, now)
  assert.deepEqual(result.open.map(request => [request.id, request.ageDays, request.remaining, request.paid]), [['older', 21, 3000, 500], ['newer', 4, 550, 250]])
  assert.equal(result.outstanding, 3550)
  assert.equal(result.markers.length, 3)
})
