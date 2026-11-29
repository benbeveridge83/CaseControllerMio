const amount = value => Math.max(0, Number(value) || 0)
const timestamp = value => { const time = Date.parse(value || ''); return Number.isFinite(time) ? time : null }

export function triageMatter(row, now = Date.now(), unpaidDays = 7) {
  const requests = (row.requests || []).filter(request => (request.sent_dates || []).some(date => timestamp(date) != null))
    .map(request => { const sent_dates = request.sent_dates.filter(date => timestamp(date) != null).sort((a, b) => timestamp(a) - timestamp(b))
      return { ...request, remaining: amount(request.balance), sent_dates, firstSent: sent_dates[0], ageDays: Math.max(0, Math.floor((now - timestamp(sent_dates[0])) / 86400000)) } })
  const open = requests.filter(request => request.remaining > 0.005).sort((a, b) => b.ageDays - a.ageDays || b.remaining - a.remaining)
  const firstOpen = open[0]?.firstSent || null
  const days = firstOpen ? Math.max(0, Math.floor((now - timestamp(firstOpen)) / 86400000)) : null
  const outstanding = open.reduce((sum, request) => sum + request.remaining, 0)
  // Aging is a review cue. It does not decide whether the attorney should withdraw.
  const stage = row.withdrawing ? 'In withdrawal' : !firstOpen ? 'No open sent request' : days >= unpaidDays ? 'Review for withdrawal' : 'Recently requested'
  const points = (row.points || []).filter(point => timestamp(point.date) != null && Number.isFinite(Number(point.balance)))
    .map(point => ({ ...point, time: timestamp(point.date), balance: amount(point.balance) })).sort((a, b) => a.time - b.time)
  const payments = points.filter(point => point.graph_event_kind === 'trust_transaction' && point.graph_event_direction === 'in' && amount(point.graph_event_amount) > 0)
  const markers = requests.flatMap(request => request.sent_dates.map(date => ({ date, time: timestamp(date), type: request.type, number: request.number, remaining: request.remaining })))
    .sort((a, b) => a.time - b.time)
  const retainer = amount(row.initial_retainer)
  const peak = Math.max(amount(row.trust), ...points.map(point => point.balance), 0)
  const ceiling = Math.max(retainer, peak, amount(row.minimum), 1)
  return { ...row, requests, open, firstOpen, days, outstanding, stage, points, payments, markers, ceiling,
    ceilingLabel: retainer ? 'Initial retainer / peak' : 'Peak recorded trust' }
}

export function triageRows(rows, now = Date.now(), unpaidDays = 7) {
  const priority = { 'Review for withdrawal': 0, 'Recently requested': 1, 'In withdrawal': 2, 'No open sent request': 3 }
  return rows.map(row => triageMatter(row, now, unpaidDays)).sort((a, b) => priority[a.stage] - priority[b.stage] || (b.days || 0) - (a.days || 0) || a.client.localeCompare(b.client))
}

export function sortTriageRows(rows, sort = 'attention') {
  if (sort === 'unpaid_descending' || sort === 'unpaid_ascending') {
    const direction = sort === 'unpaid_ascending' ? 1 : -1
    return [...rows].sort((a, b) => direction * ((Number(a.outstanding) || 0) - (Number(b.outstanding) || 0)) || (b.days || 0) - (a.days || 0) || String(a.client || '').localeCompare(String(b.client || '')))
  }
  if (sort === 'trust_ascending' || sort === 'trust_descending') {
    const direction = sort === 'trust_ascending' ? 1 : -1
    return [...rows].sort((a, b) => direction * ((Number(a.trust) || 0) - (Number(b.trust) || 0)) || String(a.client || '').localeCompare(String(b.client || '')))
  }
  return rows
}

export function triageChartPeriod(row, days = 90, now = Date.now()) {
  if (days === 'all') return { points: row.points, markers: row.markers, payments: row.payments }
  const cutoff = now - Number(days) * 86400000
  const previous = row.points.filter(point => point.time <= cutoff).at(-1)
  return {
    points: [...(previous ? [{ ...previous, time: cutoff, date: new Date(cutoff).toISOString(), period_start: true }] : []), ...row.points.filter(point => point.time > cutoff)],
    markers: row.markers.filter(marker => marker.time >= cutoff),
    payments: row.payments.filter(point => point.time >= cutoff)
  }
}
