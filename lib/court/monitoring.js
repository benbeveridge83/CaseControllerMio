// Scheduled docket monitoring config store. Service-role writes, owner-scoped reads.
import { createClient } from '@supabase/supabase-js'
import { PUBLIC_SUPABASE_URL } from '../../src/mioSupabasePublic.js'

const FREQUENCIES = Object.freeze(['hourly', 'daily', 'weekly', 'manual'])

export function createCourtMonitoringStore({ url, serviceKey, supabase = null, env = process.env } = {}) {
  const cfg = url && serviceKey
    ? { url, serviceKey }
    : { url: env.SUPABASE_URL || env.VITE_SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || PUBLIC_SUPABASE_URL || '', serviceKey: env.SUPABASE_SERVICE_ROLE_KEY || '' }
  if (!cfg.url || !cfg.serviceKey) throw Object.assign(new Error('Supabase service role is not configured for court monitoring.'), { code: 'COURT_MONITORING_NOT_CONFIGURED' })
  const db = supabase || createClient(cfg.url, cfg.serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })

  async function list(userId) {
    const { data, error } = await db.from('mio_court_monitoring').select('*').eq('user_id', userId).order('created_at', { ascending: false })
    if (error) throw Object.assign(new Error('Could not list court monitoring.'), { code: 'COURT_MONITORING_LIST_FAILED', cause: error })
    return data || []
  }

  async function save(userId, { matterId, county, causeNumber, frequency = 'daily', notify = true }) {
    const freq = FREQUENCIES.includes(frequency) ? frequency : 'daily'
    const { data, error } = await db.from('mio_court_monitoring').upsert({
      user_id: userId,
      matter_id: matterId,
      county,
      cause_number: causeNumber,
      frequency: freq,
      notify: Boolean(notify),
      enabled: true,
      updated_at: new Date().toISOString(),
    }).select('id').single()
    if (error) throw Object.assign(new Error('Could not save court monitoring.'), { code: 'COURT_MONITORING_SAVE_FAILED', cause: error })
    return data
  }

  async function remove(userId, id) {
    const { error } = await db.from('mio_court_monitoring').delete().eq('id', id).eq('user_id', userId)
    if (error) throw Object.assign(new Error('Could not remove court monitoring.'), { code: 'COURT_MONITORING_REMOVE_FAILED', cause: error })
    return true
  }

  return Object.freeze({ list, save, remove })
}