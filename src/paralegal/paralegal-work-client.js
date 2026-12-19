// Frontend client for Paralegal work tracking: assignments, billing review,
// and matter activity history.
import { supabase } from '../supabaseClient.js'

async function token() {
  const { data } = await supabase.auth.getSession()
  return data?.session?.access_token || ''
}

async function request(path, { method = 'GET', body } = {}) {
  const accessToken = await token()
  const res = await fetch(path, {
    method,
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(data.error || 'Paralegal request failed.'), { statusCode: res.status })
  return data
}

export const paralegalWork = {
  async assignments() { const d = await request('/api/paralegal/assignments'); return { assignments: d.assignments || [], items: d.items || [] } },
  async createAssignment(instruction, matterIds = [], parentId = null) { const d = await request('/api/paralegal/assignments', { method: 'POST', body: { instruction, matterIds, parentId } }); return { assignment: d.assignment, items: d.items || [] } },
  async updateAssignment(id, patch) { const d = await request('/api/paralegal/assignments', { method: 'PATCH', body: { id, ...patch } }); return d.assignment },
  async cancelAssignment(id) { const d = await request('/api/paralegal/assignments', { method: 'DELETE', body: { id } }); return d.assignment },
  async billing(status = '', matterId = '') { const d = await request('/api/paralegal/billing_activities'); return d.activities || [] },
  async createBilling(fields) { const d = await request('/api/paralegal/billing_activities', { method: 'POST', body: fields }); return d.activity },
  async reviewBilling(id, reviewStatus, opts = {}) { const d = await request('/api/paralegal/billing_activities', { method: 'POST', body: { id, reviewStatus, ...opts } }); return d.activity },
  async splitBilling(id, count) { const d = await request('/api/paralegal/billing_activities', { method: 'POST', body: { split: { id, count } } }); return d.activities || [] },
  async briefing() { const d = await request('/api/paralegal/briefing'); return d.briefing || {} },
  async activity(matterId = '') { const d = await request(`/api/paralegal/activity_history${matterId ? `?matterId=${encodeURIComponent(matterId)}` : ''}`); return d },
}
