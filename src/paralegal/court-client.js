// Frontend client for the Court Records endpoints. Credentials are sent to the
// server over the authenticated route and encrypted there; they never live here.
import { supabase } from '../supabaseClient.js'

async function token() {
  const { data } = await supabase.auth.getSession()
  return data?.session?.access_token || ''
}

async function request(method, body) {
  const accessToken = await token()
  const res = await fetch('/api/court', {
    method,
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(data.error || 'Court action failed.'), { statusCode: res.status })
  return data
}

export const courtClient = {
  async listPortals() {
    const data = await request('GET')
    return data.portals || []
  },
  async portalStatus() {
    const data = await request('GET')
    return { portals: data.portals || [], credentialKeyConfigured: Boolean(data.credentialKeyConfigured) }
  },
  async dispatch(tool, args = {}) {
    const data = await request('POST', { tool, args })
    return data.result
  },
  async saveCredential(portalId, credential) {
    return request('POST', { action: 'save_credential', portalId, credential })
  },
  async removeCredential(portalId) {
    return request('POST', { action: 'remove_credential', portalId })
  },
  async testCredential(portalId) {
    return request('POST', { action: 'test_credential', portalId })
  },
  async retrieveDocket(args) {
    const data = await request('POST', { tool: 'court_docket_retrieve', args })
    return data.result
  },
  async extractParties(docket) {
    const data = await request('POST', { tool: 'court_parties_extract', args: { docket } })
    return data.result
  },
  async proposeParties(matterId, extracted) {
    return request('POST', { action: 'propose_parties', matterId, extracted })
  },
  async applyParties(matterId, additions, updates) {
    return request('POST', { action: 'apply_parties', matterId, additions, updates })
  },
  async listMonitoring() {
    const data = await request('POST', { tool: 'court_monitoring_list', args: {} })
    return data.result
  },
  async saveMonitoring(args) {
    const data = await request('POST', { tool: 'court_monitoring_save', args })
    return data.result
  },
  async removeMonitoring(id) {
    const data = await request('POST', { tool: 'court_monitoring_remove', args: { id } })
    return data.result
  },
}
