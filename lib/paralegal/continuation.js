// Server-validated, user-bound continuation state for the agent's pause/resume
// protocol.
//
// When the agent pauses to let the browser execute navigation tools, the server
// seals the loop state into a single opaque HMAC-signed token. The client only
// ever sees that token (never the raw conversation state), so it cannot tamper
// with the model's context. On resume the server verifies the signature, checks
// that the token belongs to the requesting user, and enforces an expiry.

import { createHmac, timingSafeEqual } from 'node:crypto'

const TTL_MS = 15 * 60 * 1000 // 15 minutes
const TOKEN_VERSION = 1

export function continuationSecret(env = process.env) {
  return env.SUPABASE_SERVICE_ROLE_KEY
    || env.AI_GATEWAY_API_KEY
    || env.ANTHROPIC_API_KEY
    || env.OPENAI_API_KEY
    || env.VERCEL_OIDC_TOKEN
    || ''
}

function b64url(value) {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')
}

function sign(body, secret) {
  return createHmac('sha256', secret).update(body).digest('base64url')
}

export function sealContinuation({ assignmentId, state }, { userId, env = process.env } = {}) {
  const secret = continuationSecret(env)
  if (!secret) throw Object.assign(new Error('A server secret is required to seal a continuation.'), { code: 'CONTINUATION_NO_SECRET', statusCode: 503 })
  const payload = { v: TOKEN_VERSION, userId: String(userId || ''), assignmentId: assignmentId || null, state, exp: Date.now() + TTL_MS }
  const body = b64url(payload)
  return `${body}.${sign(body, secret)}`
}

export function unsealContinuation(token, { userId, env = process.env } = {}) {
  if (typeof token !== 'string' || !token.includes('.')) {
    throw Object.assign(new Error('Invalid continuation token.'), { code: 'CONTINUATION_INVALID', statusCode: 400 })
  }
  const dot = token.lastIndexOf('.')
  const body = token.slice(0, dot)
  const provided = token.slice(dot + 1)
  const secret = continuationSecret(env)
  if (!secret) throw Object.assign(new Error('A server secret is required to verify a continuation.'), { code: 'CONTINUATION_NO_SECRET', statusCode: 503 })

  const expected = Buffer.from(sign(body, secret))
  const actual = Buffer.from(provided)
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    throw Object.assign(new Error('Continuation signature is invalid.'), { code: 'CONTINUATION_INVALID', statusCode: 400 })
  }

  let payload
  try { payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) } catch {
    throw Object.assign(new Error('Invalid continuation payload.'), { code: 'CONTINUATION_INVALID', statusCode: 400 })
  }
  if (String(payload.userId || '') !== String(userId || '')) {
    throw Object.assign(new Error('Continuation does not belong to this user.'), { code: 'CONTINUATION_FORBIDDEN', statusCode: 403 })
  }
  if (!Number.isFinite(payload.exp) || payload.exp < Date.now()) {
    throw Object.assign(new Error('Continuation has expired; start over.'), { code: 'CONTINUATION_EXPIRED', statusCode: 409 })
  }
  return { assignmentId: payload.assignmentId || null, state: payload.state || {} }
}
