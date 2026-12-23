// Signed OAuth state helper for the PLAUD authorization flow. The `state`
// parameter carries the PKCE code_verifier across the browser redirect and is
// HMAC-SHA256 signed so it cannot be tampered with. The secret must match the
// one used for token encryption (RECORDINGS_ENC_KEY).

import { createHmac, timingSafeEqual } from 'node:crypto'

export function oauthSecret(env = process.env) {
  const value = String(env.RECORDINGS_ENC_KEY || env.PLAUD_OAUTH_SECRET || '').trim()
  if (!value) throw Object.assign(new Error('PLAUD OAuth secret is not configured.'), { code: 'PLAUD_OAUTH_SECRET_MISSING' })
  return value
}

export function signState(payload = {}, secretValue) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  const sig = createHmac('sha256', secretValue).update(body).digest('base64url')
  return `${body}.${sig}`
}

export function verifyState(token = '', secretValue) {
  const [body, sig] = String(token || '').split('.')
  if (!body || !sig) return null
  const expected = createHmac('sha256', secretValue).update(body).digest('base64url')
  const a = Buffer.from(sig)
  const b = Buffer.from(expected)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null
  try { return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) } catch { return null }
}
