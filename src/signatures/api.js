import { supabase } from '../supabaseClient.js'

export async function signatureRequest(action, values = {}, { staff = false, signal } = {}) {
  const headers = { 'Content-Type': 'application/json' }
  if (staff) {
    const { data } = await supabase.auth.getSession()
    if (!data?.session?.access_token) throw new Error('Sign in to Mio to manage signature requests.')
    headers.Authorization = 'Bearer ' + data.session.access_token
  }
  const response = await fetch('/api/document-signatures', {
    method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer',
    headers, body: JSON.stringify({ action, ...values }), signal,
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw Object.assign(new Error(body.error || 'Mio could not access the signature request. Try again.'),
    { status: response.status })
  return body
}
