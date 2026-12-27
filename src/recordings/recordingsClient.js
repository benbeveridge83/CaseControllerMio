// Frontend client for the Recordings API. All calls go through the single
// /api/recordings function with ?action=... and the signed-in Supabase JWT,
// mirroring the email dashboard client.

import { supabase } from '../supabaseClient.js'

async function sessionToken() {
  const { data } = await supabase.auth.getSession()
  return data?.session?.access_token || ''
}

async function request(action, { method = 'GET', body, params } = {}) {
  const query = new URLSearchParams({ action })
  for (const [key, value] of Object.entries(params || {})) {
    if (value != null) query.set(key, String(value))
  }
  const accessToken = await sessionToken()
  const res = await fetch(`/api/recordings?${query.toString()}`, {
    method,
    headers: { Authorization: `Bearer ${accessToken}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(data.error || `Recordings request failed (${res.status}).`), { statusCode: res.status, code: data.code })
  return data
}

export const recordingsClient = {
  status: () => request('status'),
  sangomaPreviewStatus: () => request('sangoma_preview_status'),
  sangomaPreview: (date) => request('sangoma_preview', { method: 'POST', body: { date } }),
  sync: (after) => request('sync', { params: { after } }),
  list: (params) => request('list', { params }),
  get: (id) => request('get', { params: { id } }),
  predict: (id) => request('predict', { params: { id } }),
  assign: (body) => request('assign', { method: 'POST', body }),
  dismiss: (body) => request('dismiss', { method: 'POST', body }),
  defer: (body) => request('defer', { method: 'POST', body }),
  archive: (id) => request('archive', { params: { id } }),
  suggestions: (id) => request('suggestions', { params: { id } }),
  matter: (matterId, limit) => request('matter', { params: { matterId, limit } }),
  departmentSummary: (department) => request('department_summary', { params: { department } }),
  departmentList: (department, params) => request('department_list', { params: { department, ...params } }),
  myScope: () => request('my_scope'),
  grantMembership: (userId, department) => request('grant_membership', { method: 'POST', body: { userId, department } }),
  revokeMembership: (userId, department) => request('revoke_membership', { method: 'POST', body: { userId, department } }),
  listMemberships: () => request('list_memberships'),
  plaudAuthorize: () => request('plaud_authorize'),
  plaudStatus: () => request('plaud_status'),
  plaudDisconnect: () => request('plaud_disconnect'),
  plaudTest: () => request('plaud_test'),
}
