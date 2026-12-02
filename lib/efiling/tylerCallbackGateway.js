// Tyler EFM callback entry point for Case Controller Mio.
// SECURITY: Do not acknowledge or persist a callback until Tyler's official
// callback transport, signature verification, replay semantics, and response
// contract have been implemented from the private integration specification.
// An HTTP 2xx here would falsely acknowledge an untrusted or unprocessed
// filing event and could silently lose critical court-status notifications.
//
// POST is fail-closed behind three independent, server-owned gates:
//   1. a trusted Stage/Production signing certificate is installed
//      (TYLER_EFM_STAGE_SIGNING_CERT / TYLER_EFM_PRODUCTION_SIGNING_CERT);
//   2. the callback is explicitly activated (TYLER_EFM_CALLBACK_ACTIVATED=true),
//      so installing a certificate alone can never make the route live; and
//   3. the status resolver and recording behavior have been validated against
//      real Tyler Stage fixtures (TYLER_EFM_CALLBACK_STATUS_VALIDATED=true).
// A callback is acknowledged (HTTP 2xx) only after all three gates pass.
import { createTokenBucketRateLimiter } from './tylerRateLimit.js'
import { createTylerMetrics } from './tylerMetrics.js'
import { createTylerAlerter } from './tylerAlerting.js'

// Best-effort per-warm-instance rate limiting and alerting. A multi-instance
// production rollout should back these with a shared store (tylerRateLimitStore.js)
// and a durable alert sink; see those modules. 60 requests/minute per client.
const fallbackRateLimiter = createTokenBucketRateLimiter({ capacity: 60, refillPerSecond: 1 })
const metrics = createTylerMetrics()
const alerter = createTylerAlerter({
  thresholds: {
    tyler_callback_rate_limited: 20,
    tyler_callback_rate_limit_unavailable: 3,
    tyler_callback_rejected: 50,
  },
})

function note(name) {
  metrics.increment(name)
  alerter.evaluate(name, metrics.snapshot()[name] || 0)
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')

  const certConfigured = Boolean(
    process.env.TYLER_EFM_STAGE_SIGNING_CERT || process.env.TYLER_EFM_PRODUCTION_SIGNING_CERT,
  )
  const activated = process.env.TYLER_EFM_CALLBACK_ACTIVATED === 'true'
  const validated = process.env.TYLER_EFM_CALLBACK_STATUS_VALIDATED === 'true'

  if (req.method === 'GET' || req.method === 'HEAD') {
    // Non-sensitive diagnostics only. This is NOT a Tyler handshake.
    const result = {
      service: 'mio-tyler-efm-callback',
      state: validated
        ? 'awaiting_tyler_certification'
        : activated
          ? 'awaiting_tyler_stage_fixtures'
          : certConfigured
            ? 'certificate_installed_not_activated'
            : 'awaiting_tyler_callback_specification',
      acceptsNotifications: false,
      stageActivated: false,
    }
    if (req.method === 'HEAD') return res.status(200).end()
    return res.status(200).json(result)
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, HEAD, POST')
    return res.status(405).json({ ok: false, error: 'Method not allowed.' })
  }

  // Build the Supabase service client before rate limiting so a shared-store
  // limiter (cross-instance) can use it. Falls back to the in-memory limiter when
  // Supabase is not configured or the shared store is not opted in.
  const { createClient } = await import('@supabase/supabase-js')
  const { createTylerCallbackRateLimiter } = await import('./tylerRateLimitStore.js')
  const url = String(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '')
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
  const serviceClient = url && serviceKey
    ? createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
    : null

  // Rate limit before any parsing or verification.
  const clientKey = String(req.headers?.['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim()
  const rateLimiter = createTylerCallbackRateLimiter({ serviceClient, env: process.env, fallback: fallbackRateLimiter })
  let rate
  try {
    rate = await rateLimiter.allow(clientKey)
  } catch {
    note('tyler_callback_rate_limit_unavailable')
    res.setHeader('Retry-After', '3600')
    return res.status(503).json({ ok: false, code: 'TYLER_CALLBACK_RATE_LIMIT_UNAVAILABLE', message: 'Tyler EFM callback rate limiter is temporarily unavailable.' })
  }
  if (!rate.allowed) {
    note('tyler_callback_rate_limited')
    res.setHeader('Retry-After', String(Math.ceil((rate.retryAfterMs || 1000) / 1000)))
    return res.status(429).json({ ok: false, code: 'TYLER_CALLBACK_RATE_LIMITED', message: 'Too many requests.' })
  }

  // Gate 1: a trusted signing certificate must be installed.
  if (!certConfigured) {
    res.setHeader('Retry-After', '3600')
    return res.status(503).json({
      ok: false,
      code: 'TYLER_CALLBACK_NOT_ACTIVATED',
      message: 'Tyler EFM callback processing is not yet activated.',
    })
  }

  // Gate 2: installing a certificate alone must NOT make the route live. The
  // callback must be explicitly activated by a server-owned flag.
  if (!activated) {
    res.setHeader('Retry-After', '3600')
    return res.status(503).json({
      ok: false,
      code: 'TYLER_CALLBACK_NOT_ACTIVATED',
      message: 'Tyler EFM callback processing is not yet activated.',
    })
  }

  // Gate 3: do not acknowledge a callback as successfully processed until the
  // status and recording behavior have been validated against Stage fixtures.
  if (!validated) {
    res.setHeader('Retry-After', '3600')
    return res.status(503).json({
      ok: false,
      code: 'TYLER_CALLBACK_NOT_VALIDATED',
      message: 'Tyler EFM callback status and recording have not been validated against Stage fixtures.',
    })
  }

  const { processTylerCallback } = await import('./tylerCallbackProcessor.js')
  const { createSupabaseTylerReceiptRecorder } = await import('./tylerNfrcProcessor.js')
  const { readTylerCertificatePinAllowlist } = await import('./tylerSecrets.js')

  if (!serviceClient) {
    res.setHeader('Retry-After', '3600')
    return res.status(503).json({ ok: false, code: 'TYLER_CALLBACK_NOT_ACTIVATED', message: 'Tyler EFM callback server configuration is incomplete.' })
  }

  let rawXml = ''
  if (typeof req.body === 'string') rawXml = req.body
  else if (Buffer.isBuffer(req.body)) rawXml = req.body.toString('utf8')
  else if (req.body && typeof req.body === 'object' && req.rawBody) rawXml = String(req.rawBody)
  if (!rawXml || Buffer.byteLength(rawXml, 'utf8') > 8 * 1024 * 1024) {
    return res.status(400).json({ ok: false, code: 'TYLER_CALLBACK_INVALID', message: 'Invalid or oversized SOAP payload.' })
  }

  const environment = process.env.TYLER_EFM_ENVIRONMENT === 'production' ? 'production' : 'stage'
  const trustedCertificatePem = environment === 'production'
    ? process.env.TYLER_EFM_PRODUCTION_SIGNING_CERT
    : process.env.TYLER_EFM_STAGE_SIGNING_CERT
  // A rotating allowlist (plus the single pin) lets a new signing certificate be
  // added before the old one is retired. null means "trust the configured PEM
  // exactly", preserving the previous pinless behavior.
  const approvedCertificateSha256Allowlist = readTylerCertificatePinAllowlist(environment, process.env)

  try {
    const { acknowledgment } = await processTylerCallback({
      rawXml,
      environment,
      trustedCertificatePem,
      approvedCertificateSha256Allowlist: approvedCertificateSha256Allowlist || undefined,
      // Placeholder: replace with a Stage-validated status resolver before
      // setting TYLER_EFM_CALLBACK_STATUS_VALIDATED=true. Until then gate 3
      // keeps this branch unreachable.
      resolveStatus: async () => 'unknown',
      recordReceipt: createSupabaseTylerReceiptRecorder(serviceClient),
    })
    note('tyler_callback_processed')
    res.setHeader('Content-Type', 'text/xml; charset=utf-8')
    return res.status(200).send ? res.status(200).send(acknowledgment) : res.status(200).end(acknowledgment)
  } catch (error) {
    note('tyler_callback_rejected')
    res.setHeader('Retry-After', '3600')
    return res.status(503).json({ ok: false, code: 'TYLER_CALLBACK_REJECTED', message: error?.message || 'Callback rejected.' })
  }
}

