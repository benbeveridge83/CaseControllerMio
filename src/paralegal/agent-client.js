// Frontend client for the unified Paralegal agent + provider status endpoints.
import { supabase } from '../supabaseClient.js'
import { normalizeNeedToSetSnapshot } from './need-to-set-snapshot.js'

async function token() {
  const { data } = await supabase.auth.getSession()
  return data?.session?.access_token || ''
}

export const paralegalAgent = {
  async ask({ message, history = [], snapshot = [], model = '', signal }) {
    const accessToken = await token()
    const res = await fetch('/api/paralegal/agent', {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, history, snapshot: normalizeNeedToSetSnapshot(snapshot), model }),
      signal,
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok || !data.ok) throw Object.assign(new Error(data.error || 'Paralegal agent failed.'), { statusCode: res.status })
    return data
  },
  async providerStatus() {
    const accessToken = await token()
    const res = await fetch('/api/paralegal/provider-status', { headers: { Authorization: `Bearer ${accessToken}` } })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw Object.assign(new Error(data.error || 'Provider status failed.'), { statusCode: res.status })
    return data.status || {}
  },
  async connectionTest() {
    const accessToken = await token()
    const res = await fetch('/api/paralegal/connection-test', { headers: { Authorization: `Bearer ${accessToken}` } })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw Object.assign(new Error(data.error || 'Connection test failed.'), { statusCode: res.status })
    return data
  },
  async computerUse({ task, url, domains, maxSteps, signal }) {
    const accessToken = await token()
    const res = await fetch('/api/paralegal/computer-use', {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ task, url, domains, maxSteps }),
      signal,
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok || !data.ok) throw Object.assign(new Error(data.error || 'Computer Use failed.'), { statusCode: res.status })
    return data
  },
  async gatewayHealth() {
    const accessToken = await token()
    const res = await fetch('/api/paralegal/gateway-health', { headers: { Authorization: `Bearer ${accessToken}` } })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw Object.assign(new Error(data.error || 'Gateway health check failed.'), { statusCode: res.status })
    return data
  },
  async sandboxTest() {
    const accessToken = await token()
    const res = await fetch('/api/paralegal/sandbox-test', { method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }, body: '{}' })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw Object.assign(new Error(data.error || 'Sandbox test failed.'), { statusCode: res.status })
    return data
  },
}
