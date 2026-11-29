const amount = value => Math.max(0, Number(value) || 0)
const timestamp = value => { const time = Date.parse(value || ''); return Number.isFinite(time) ? time : null }

export function triageMatter(row, now = Date.now()) {
  const requests = (row.requests || []).filter(request => (request.sent_dates || []).some(date => timestamp(date) != null))
    .map(request => ({ ...request, remaining: amount(request.balance), sent_dates: request.sent_dates.filter(date => timestamp(date) != null).sort() }))
  const open = requests.filter(request => request.remaining > 0.005)
  const firstOpen = open.flatMap(request => request.sent_dates).sort()[0] || null
  const days = firstOpen ? Math.max(0, Math.floor((now - timestamp(firstOpen)) / 86400000)) : null
  const outstanding = open.reduce((sum, request) => sum + request.remaining, 0)
  // Aging is a review cue. It does not decide whether the attorney should withdraw.
  const stage = row.withdrawing ? 'In withdrawal' : !firstOpen ? 'No open sent request' : days >= 14 ? 'Review now' : days >= 7 ? 'Follow up' : 'Recently requested'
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

export function triageRows(rows, now = Date.now()) {
  const priority = { 'Review now': 0, 'Follow up': 1, 'Recently requested': 2, 'In withdrawal': 3, 'No open sent request': 4 }
  return rows.map(row => triageMatter(row, now)).sort((a, b) => priority[a.stage] - priority[b.stage] || (b.days || 0) - (a.days || 0) || a.client.localeCompare(b.client))
}
