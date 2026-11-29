import test from 'node:test'
import assert from 'node:assert/strict'
import { triageMatter, triageRows, triageChartPeriod } from '../src/mioWithdrawalTriage.js'

const now = Date.parse('2026-11-29T12:00:00Z')
const base = { matter_id: 'one', client: 'A', trust: 395.83, minimum: 2000, initial_retainer: 3500,
  requests: [{ id: 'invoice-1', type: 'trust_request', total: 3104.17, paid: 0, balance: 3104.17, sent_dates: ['2026-11-01T12:00:00Z', '2026-11-28T12:00:00Z'] }],
  points: [{ date: '2026-10-01T12:00:00Z', balance: 3500, graph_event_kind: 'opening' }, { date: '2026-11-15T12:00:00Z', balance: 395.83, graph_event_kind: 'trust_transaction', graph_event_direction: 'out', graph_event_amount: 3104.17 }] }

test('oldest still-unpaid request determines review age, even after a resend', () => {
  const result = triageMatter(base, now)
  assert.equal(result.stage, 'Review now')
  assert.equal(result.days, 28)
  assert.equal(result.markers.length, 2)
  assert.equal(result.outstanding, 3104.17)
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
