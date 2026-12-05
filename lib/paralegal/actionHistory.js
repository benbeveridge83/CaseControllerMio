// Durable Paralegal action history. Writes are server-side (service role);
// reads are owner-scoped via RLS so the UI can list the user's own history.
import { createClient } from '@supabase/supabase-js'
import { PUBLIC_SUPABASE_URL } from '../../src/mioSupabasePublic.js'

export function createActionHistory({ url, serviceKey, supabase = null, env = process.env } = {}) {
  const cfg = url && serviceKey
    ? { url, serviceKey }
    : { url: env.SUPABASE_URL || env.VITE_SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || PUBLIC_SUPABASE_URL || '', serviceKey: env.SUPABASE_SERVICE_ROLE_KEY || '' }
  if (!cfg.url || !cfg.serviceKey) {
    throw Object.assign(new Error('Supabase service role is not configured for action history.'), { code: 'ACTIONS_STORE_NOT_CONFIGURED' })
  }
  const db = supabase || createClient(cfg.url, cfg.serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })

  async function record({ userId, matterId = null, action, status = 'pending', payload = {}, result = null, error = null }) {
    const { data, error: err } = await db
      .from('mio_paralegal_actions')
      .insert({ user_id: userId, matter_id: matterId, action, status, payload, result, error })
      .select('id')
      .single()
    if (err) throw Object.assign(new Error('Could not record the Paralegal action.'), { code: 'ACTIONS_RECORD_FAILED', cause: err })
    return data?.id
  }

  async function complete(id, { status = 'completed', result = null, error = null } = {}) {
    const { error: err } = await db
      .from('mio_paralegal_actions')
      .update({ status, result, error, completed_at: new Date().toISOString() })
      .eq('id', id)
    if (err) throw Object.assign(new Error('Could not update the Paralegal action.'), { code: 'ACTIONS_UPDATE_FAILED', cause: err })
    return true
  }

  return Object.freeze({ record, complete })
}
