// Frontend client for the Paralegal action + status endpoints.
import { supabase } from '../supabaseClient.js'

async function token() {
  const { data } = await supabase.auth.getSession()
  return data?.session?.access_token || ''
}

export const paralegalActions = {
  async call(tool, args = {}, snapshot = [], contacts = {}) {
    const accessToken = await token()
    const res = await fetch('/api/paralegal/actions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool, args, snapshot, contacts }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw Object.assign(new Error(data.error || 'Paralegal action failed.'), { statusCode: res.status })
    return data.result
  },
  async history() {
    const accessToken = await token()
    const res = await fetch('/api/paralegal/actions?action=history', { headers: { Authorization: `Bearer ${accessToken}` } })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw Object.assign(new Error(data.error || 'History load failed.'), { statusCode: res.status })
    return data.actions || []
  },
  async status() {
    const accessToken = await token()
    const res = await fetch('/api/paralegal/status', { headers: { Authorization: `Bearer ${accessToken}` } })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw Object.assign(new Error(data.error || 'Status failed.'), { statusCode: res.status })
    return data.status || {}
  },
}
