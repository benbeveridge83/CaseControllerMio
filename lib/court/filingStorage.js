// Court filing storage: register downloaded court documents into mio_court_documents
// (NOT mio_efiling_filing_receipts, which is for e-filing receipts). Dedupes by
// SHA-256 so the same document is never stored twice. Writes use the service role.

import { createHash } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { PUBLIC_SUPABASE_URL } from '../../src/mioSupabasePublic.js'

export function sha256Hex(content) {
  return createHash('sha256').update(String(content ?? '')).digest('hex')
}

export function createFilingStorage({ url, serviceKey, supabase = null, env = process.env } = {}) {
  const cfg = url && serviceKey
    ? { url, serviceKey }
    : { url: env.SUPABASE_URL || env.VITE_SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || PUBLIC_SUPABASE_URL || '', serviceKey: env.SUPABASE_SERVICE_ROLE_KEY || '' }
  if (!cfg.url || !cfg.serviceKey) throw Object.assign(new Error('Supabase service role is not configured for filing storage.'), { code: 'FILING_STORAGE_NOT_CONFIGURED' })
  const db = supabase || createClient(cfg.url, cfg.serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })

  async function findBySha256(ownerId, sha256) {
    const { data, error } = await db.from('mio_court_documents').select('id, sha256').eq('owner_id', ownerId).eq('sha256', sha256).maybeSingle()
    if (error) throw Object.assign(new Error('Could not check for an existing filing.'), { code: 'FILING_LOOKUP_FAILED', cause: error })
    return data || null
  }

  async function register({ ownerId, matterId = null, causeNumber = null, documentKey = null, title = null, storagePath, sha256, fileName = null }) {
    if (!ownerId || !storagePath || !sha256) throw Object.assign(new Error('ownerId, storagePath, and sha256 are required to register a filing.'), { code: 'FILING_INVALID' })
    const existing = await findBySha256(ownerId, sha256)
    if (existing) return { id: existing.id, duplicate: true }
    const { data, error } = await db.from('mio_court_documents').insert({
      owner_id: ownerId,
      matter_id: matterId,
      cause_number: causeNumber,
      document_key: documentKey,
      title,
      file_name: fileName,
      storage_path: storagePath,
      sha256,
    }).select('id').single()
    if (error) throw Object.assign(new Error('Could not register the filing.'), { code: 'FILING_REGISTER_FAILED', cause: error })
    return { id: data?.id, duplicate: false }
  }

  return Object.freeze({ register, findBySha256 })
}

