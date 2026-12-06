// Court retrieval history. Server writes via the service role; reads are owner-scoped.
import { createClient } from '@supabase/supabase-js'
import { PUBLIC_SUPABASE_URL } from '../../src/mioSupabasePublic.js'

export function createCourtRetrievalStore({ url, serviceKey, supabase = null, env = process.env } = {}) {
  const cfg = url && serviceKey
    ? { url, serviceKey }
    : { url: env.SUPABASE_URL || env.VITE_SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || PUBLIC_SUPABASE_URL || '', serviceKey: env.SUPABASE_SERVICE_ROLE_KEY || '' }
  if (!cfg.url || !cfg.serviceKey) throw Object.assign(new Error('Supabase service role is not configured for court retrieval history.'), { code: 'COURT_RETRIEVAL_STORE_NOT_CONFIGURED' })
  const db = supabase || createClient(cfg.url, cfg.serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })

  async function record({ userId, portalId = null, matterId = null, causeNumber = null, documentKey = null, status = 'completed', meta = {}, error = null }) {
    const { data, err } = await db.from('mio_court_retrievals').insert({
      user_id: userId, portal_id: portalId, matter_id: matterId, cause_number: causeNumber,
      document_key: documentKey, status, meta, error, completed_at: status === 'completed' || status === 'failed' ? new Date().toISOString() : null,
    }).select('id').single()
    if (err) throw Object.assign(new Error('Could not record court retrieval.'), { code: 'COURT_RETRIEVAL_RECORD_FAILED', cause: err })
    return data?.id
  }

  async function listDocumentKeys(userId, matterId) {
    const { data, error } = await db.from('mio_court_retrievals').select('document_key').eq('user_id', userId).eq('matter_id', matterId).not('document_key', 'is', null)
    if (error) throw Object.assign(new Error('Could not list court retrieval document keys.'), { code: 'COURT_RETRIEVAL_KEYS_FAILED', cause: error })
    return (data || []).map((row) => ({ documentKey: row.document_key }))
  }

  return Object.freeze({ record, listDocumentKeys })
}
