// Server-side PLAUD token storage. Follows the firm's existing credential model:
// tokens are encrypted (AES-256-GCM) and stored in public.mio_provider_connections
// (service-role only — the table has no public RLS policies). Never readable by the
// browser. The PLAUD account is firm-level, keyed by (org_id, provider, account_key).

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { PUBLIC_SUPABASE_URL } from '../../src/mioSupabasePublic.js'

const PROVIDER = 'plaud'
const ACCOUNT_KEY = 'plaud-personal'
const ORG_ID = 'beveridgelawfirm'

function serverConfig(env = process.env) {
  return {
    url: env.SUPABASE_URL || env.VITE_SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || PUBLIC_SUPABASE_URL || '',
    serviceKey: env.SUPABASE_SERVICE_ROLE_KEY || '',
  }
}

function keyFromBase64(value) {
  const buf = Buffer.from(String(value || '').trim(), 'base64')
  if (buf.length !== 32) throw Object.assign(new Error('RECORDINGS_ENC_KEY must be a base64-encoded 32-byte key.'), { code: 'PLAUD_ENC_KEY_INVALID' })
  return buf
}

export function createPlaudTokenStore({ url, serviceKey, encKey, supabase = null, env = process.env } = {}) {
  const cfg = url && serviceKey ? { url, serviceKey } : serverConfig(env)
  if (!cfg.url || !cfg.serviceKey) {
    throw Object.assign(new Error('Supabase service role is not configured for PLAUD token storage.'), { code: 'PLAUD_STORE_NOT_CONFIGURED' })
  }
  const key = keyFromBase64(encKey || env.RECORDINGS_ENC_KEY)
  const db = supabase || createClient(cfg.url, cfg.serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })

  function encrypt(plaintext) {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    const ct = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()])
    const tag = cipher.getAuthTag()
    return { iv: iv.toString('base64'), tag: tag.toString('base64'), data: ct.toString('base64') }
  }

  function decrypt({ iv, tag, data }) {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'))
    decipher.setAuthTag(Buffer.from(tag, 'base64'))
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8')
  }

  async function save(token) {
    const sealed = encrypt(JSON.stringify({
      accessToken: token.accessToken || '',
      refreshToken: token.refreshToken || '',
      expiresAt: token.expiresAt || null,
      clientId: token.clientId || '',
    }))
    const { error } = await db.from('mio_provider_connections').upsert({
      org_id: ORG_ID,
      provider: PROVIDER,
      account_key: ACCOUNT_KEY,
      token_ref: `${sealed.tag}.${sealed.data}`,
      token_ref_iv: sealed.iv,
      scopes: Array.isArray(token.scopes) ? token.scopes : String(token.scopes || '').split(' ').filter(Boolean),
      account_label: token.accountLabel || null,
      status: 'connected',
      last_error: null,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'org_id,provider,account_key' })
    if (error) throw Object.assign(new Error('Could not store PLAUD tokens.'), { code: 'PLAUD_STORE_SAVE_FAILED', cause: error })
    return true
  }

  async function load() {
    const { data, error } = await db.from('mio_provider_connections')
      .select('token_ref, token_ref_iv, scopes, account_label, status, last_sync_at, last_error')
      .eq('org_id', ORG_ID).eq('provider', PROVIDER).eq('account_key', ACCOUNT_KEY).maybeSingle()
    if (error) throw Object.assign(new Error('Could not load PLAUD tokens.'), { code: 'PLAUD_STORE_LOAD_FAILED', cause: error })
    if (!data || !data.token_ref || !data.token_ref_iv) return null
    try {
      const [tag, ...rest] = data.token_ref.split('.')
      const parsed = JSON.parse(decrypt({ iv: data.token_ref_iv, tag, data: rest.join('.') }))
      return {
        accessToken: parsed.accessToken,
        refreshToken: parsed.refreshToken,
        expiresAt: parsed.expiresAt,
        clientId: parsed.clientId || '',
        scopes: data.scopes || [],
        accountLabel: data.account_label,
        status: data.status,
        lastSyncAt: data.last_sync_at,
        lastError: data.last_error,
      }
    } catch {
      return null
    }
  }

  async function remove() {
    const { error } = await db.from('mio_provider_connections')
      .delete().eq('org_id', ORG_ID).eq('provider', PROVIDER).eq('account_key', ACCOUNT_KEY)
    if (error) throw Object.assign(new Error('Could not remove PLAUD tokens.'), { code: 'PLAUD_STORE_REMOVE_FAILED', cause: error })
    return true
  }

  async function markSync({ error: lastError = null, syncedAt = null } = {}) {
    await db.from('mio_provider_connections').update({
      last_sync_at: syncedAt ? new Date(syncedAt).toISOString() : new Date().toISOString(),
      last_error: lastError,
    }).eq('org_id', ORG_ID).eq('provider', PROVIDER).eq('account_key', ACCOUNT_KEY)
  }

  return Object.freeze({ save, load, remove, markSync })
}
