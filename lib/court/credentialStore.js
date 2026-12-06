// Encrypted court-portal credential storage (AES-256-GCM). Service-role only,
// so passwords never reach the browser, the language model, logs, or source.
import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { PUBLIC_SUPABASE_URL } from '../../src/mioSupabasePublic.js'

function keyFor(secret) {
  return createHash('sha256').update(String(secret || '')).digest()
}

export function encryptCredential(secret, plaintext) {
  const key = keyFor(secret)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const data = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return JSON.stringify({ iv: iv.toString('base64'), tag: tag.toString('base64'), data: data.toString('base64') })
}

export function decryptCredential(secret, payload) {
  const parsed = JSON.parse(payload)
  const key = keyFor(secret)
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(parsed.iv, 'base64'))
  decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'))
  return Buffer.concat([decipher.update(Buffer.from(parsed.data, 'base64')), decipher.final()]).toString('utf8')
}

export function createCourtCredentialStore({ url, serviceKey, supabase = null, env = process.env, secret = null } = {}) {
  const cfg = url && serviceKey
    ? { url, serviceKey }
    : { url: env.SUPABASE_URL || env.VITE_SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || PUBLIC_SUPABASE_URL || '', serviceKey: env.SUPABASE_SERVICE_ROLE_KEY || '' }
  const encSecret = secret || env.COURT_CREDENTIAL_ENCRYPTION_KEY || ''
  if (!cfg.url || !cfg.serviceKey) {
    throw Object.assign(new Error('Supabase service role is not configured for court credentials.'), { code: 'COURT_CRED_STORE_NOT_CONFIGURED' })
  }
  if (!encSecret) {
    throw Object.assign(new Error('COURT_CREDENTIAL_ENCRYPTION_KEY is required for court credential storage (no service-role fallback).'), { code: 'COURT_CRED_KEY_NOT_CONFIGURED' })
  }
  const db = supabase || createClient(cfg.url, cfg.serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })

  async function save(userId, portalId, credential) {
    const encrypted = encryptCredential(encSecret, JSON.stringify(credential))
    const { error } = await db.from('mio_court_portal_credentials').upsert({
      user_id: userId,
      portal_id: portalId,
      credential_encrypted: encrypted,
      updated_at: new Date().toISOString(),
    })
    if (error) throw Object.assign(new Error('Could not store court credential.'), { code: 'COURT_CRED_SAVE_FAILED', cause: error })
    return true
  }

  async function load(userId, portalId) {
    const { data, error } = await db.from('mio_court_portal_credentials').select('credential_encrypted').eq('user_id', userId).eq('portal_id', portalId).maybeSingle()
    if (error) throw Object.assign(new Error('Could not load court credential.'), { code: 'COURT_CRED_LOAD_FAILED', cause: error })
    if (!data) return null
    return JSON.parse(decryptCredential(encSecret, data.credential_encrypted))
  }

  async function remove(userId, portalId) {
    const { error } = await db.from('mio_court_portal_credentials').delete().eq('user_id', userId).eq('portal_id', portalId)
    if (error) throw Object.assign(new Error('Could not remove court credential.'), { code: 'COURT_CRED_REMOVE_FAILED', cause: error })
    return true
  }

  async function listPortalIds(userId) {
    const { data, error } = await db.from('mio_court_portal_credentials').select('portal_id').eq('user_id', userId)
    if (error) throw Object.assign(new Error('Could not list court credential portal ids.'), { code: 'COURT_CRED_LIST_FAILED', cause: error })
    return (data || []).map((row) => row.portal_id)
  }

  return Object.freeze({ save, load, remove, listPortalIds })
}

// Secret-free check: whether COURT_CREDENTIAL_ENCRYPTION_KEY is set. Used by the
// settings/diagnostics UI to confirm the key is present without exposing it.
export function courtCredentialKeyConfigured(env = process.env) {
  return Boolean(String(env.COURT_CREDENTIAL_ENCRYPTION_KEY || '').trim())
}
