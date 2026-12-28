// Server-authorized Tyler Stage authentication + payment-account probe.
//
// SECURITY MODEL (mirrors tylerSubmitApi.js):
//   - The signing certificate + private key are read ONLY from server-side
//     environment variables (Vercel secrets). They never appear in the client
//     bundle, the database, source control, or logs.
//   - The Stage password is accepted ONLY in the request body for this one call;
//     it is never persisted, never logged, and never returned.
//   - Administrator authorization is an EXPLICIT allowlist of verified email
//     addresses (TYLER_STAGE_ADMIN_EMAILS). A bare email-domain suffix is not
//     accepted; if no allowlist is configured the endpoint fails closed.
//   - The caller's Mio session is verified server-side (Bearer token). CSRF is
//     mitigated by the bearer-token scheme (no ambient cookie credential) plus an
//     optional Origin allowlist. Requests are rate limited per user.
//   - The response is redacted: no password, no PasswordHash, no account tokens,
//     no full card numbers.
//   - This performs ONLY read-only operations (AuthenticateUser,
//     GetPaymentAccountList, GetPaymentAccountTypeList). No filing is submitted,
//     no e-service is triggered, and no payment is authorized.
import { X509Certificate, createPrivateKey } from 'node:crypto'
import { createTylerUserServiceClient } from './tylerUserServiceClient.js'
import { createTylerFirmServiceClient } from './tylerFirmServiceClient.js'
import { createTokenBucketRateLimiter } from './tylerRateLimit.js'

const STAGE_USER_ENDPOINT = 'https://texas-stage.tylertech.cloud/EFM/EFMUserService.svc'
const STAGE_FIRM_ENDPOINT = 'https://texas-stage.tylertech.cloud/EFM/EFMFirmService.svc'

// Allowlisted client-facing error messages. The handler never forwards a raw
// upstream error.message to the browser; it maps a recognized error.category to
// a fixed message and otherwise returns a generic one, keeping raw SOAP text,
// secrets, and stack traces out of client responses.
const SAFE_CLIENT_ERRORS = Object.freeze({
  authentication: 'Tyler Stage authentication failed.',
  soap_fault: 'Tyler Stage returned a SOAP fault.',
  tyler_error: 'Tyler Stage returned an error.',
  transport: 'Tyler Stage could not be reached.',
  unexpected: 'Tyler Stage request failed.',
})

function parseAllowlist(value = '') {
  return String(value || '')
    .split(/[\s,]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
}

function readEnv(source = process.env) {
  return {
    signingCert: String(source.TYLER_EFM_STAGE_SIGNING_CERT || '').trim(),
    signingKey: String(source.TYLER_EFM_STAGE_SIGNING_PRIVATE_KEY || '').trim(),
    userEmail: String(source.TYLER_EFM_STAGE_USER_EMAIL || '').trim(),
    supabaseUrl: String(source.SUPABASE_URL || source.VITE_SUPABASE_URL || '').replace(/\/$/, ''),
    anonKey: String(source.SUPABASE_ANON_KEY || source.VITE_SUPABASE_ANON_KEY || ''),
    adminEmails: parseAllowlist(source.TYLER_STAGE_ADMIN_EMAILS),
    allowedOrigins: parseAllowlist(source.TYLER_STAGE_ADMIN_ORIGINS),
    userEndpoint: String(source.TYLER_EFM_STAGE_USER_ENDPOINT || STAGE_USER_ENDPOINT).trim(),
    firmEndpoint: String(source.TYLER_EFM_STAGE_FIRM_ENDPOINT || STAGE_FIRM_ENDPOINT).trim(),
  }
}

function respond(res, status, body) {
  return res.status(status).json(body)
}

// Presence + structural-validity diagnostic. Returns ONLY booleans and lengths —
// never the certificate, key, email, or any secret value.
function configDiagnostic(env, cfg) {
  const has = (name) => Object.prototype.hasOwnProperty.call(env, name)
  return {
    cert: {
      envVarPresent: has('TYLER_EFM_STAGE_SIGNING_CERT'),
      length: cfg.signingCert.length,
      hasHeader: cfg.signingCert.includes('BEGIN CERTIFICATE'),
      hasFooter: cfg.signingCert.includes('END CERTIFICATE'),
    },
    key: {
      envVarPresent: has('TYLER_EFM_STAGE_SIGNING_PRIVATE_KEY'),
      length: cfg.signingKey.length,
      hasHeader: cfg.signingKey.includes('PRIVATE KEY'),
    },
    email: {
      envVarPresent: has('TYLER_EFM_STAGE_USER_EMAIL'),
      length: cfg.userEmail.length,
    },
    adminEmails: { count: cfg.adminEmails.length },
    origins: { count: cfg.allowedOrigins.length },
    supabase: { urlPresent: Boolean(cfg.supabaseUrl), anonKeyPresent: Boolean(cfg.anonKey) },
  }
}

export function createTylerStageAuthHandler({ http = fetch, env = process.env, rateLimiter } = {}) {
  const limiter = rateLimiter || createTokenBucketRateLimiter({ capacity: 5, refillPerSecond: 1 / 60 })

  return async function handler(req, res) {
    if (req.method !== 'POST') return respond(res, 405, { ok: false, error: 'POST required.' })

    const cfg = readEnv(env)
    if (!cfg.supabaseUrl || !cfg.anonKey) {
      return respond(res, 503, { ok: false, error: 'Supabase server configuration is incomplete.' })
    }
    if (cfg.adminEmails.length === 0) {
      return respond(res, 503, { ok: false, error: 'Administrator allowlist (TYLER_STAGE_ADMIN_EMAILS) is not configured.' })
    }

    // 1. Verify the caller's session server-side; never trust a client-supplied id.
    const authorization = String(req.headers?.authorization || '')
    const token = authorization.replace(/^Bearer\s+/i, '').trim()
    if (!token) return respond(res, 401, { ok: false, error: 'Missing Mio session token.' })
    const verify = await http(`${cfg.supabaseUrl}/auth/v1/user`, {
      headers: { Authorization: `Bearer ${token}`, apikey: cfg.anonKey },
    })
    if (!verify.ok) return respond(res, 401, { ok: false, error: 'Your Mio session could not be verified.' })
    const session = await verify.json().catch(() => ({}))
    const userId = String(session?.id || '')
    const email = String(session?.email || '').trim().toLowerCase()
    if (!userId) return respond(res, 401, { ok: false, error: 'Your Mio session could not be verified.' })

    // Explicit administrator allowlist (exact match). No domain-suffix fallback.
    if (!cfg.adminEmails.includes(email)) {
      return respond(res, 403, { ok: false, error: 'Administrator access required.' })
    }

    // CSRF defense-in-depth: when an Origin is present it must be allowed. The
    // bearer-token scheme is the primary control (no ambient cookie credential).
    const origin = String(req.headers?.origin || '').trim().toLowerCase()
    if (origin && cfg.allowedOrigins.length && !cfg.allowedOrigins.includes(origin)) {
      return respond(res, 403, { ok: false, error: 'Request origin is not allowed.' })
    }

    // Rate limit per authenticated user.
    const gate = limiter.allow(`stage-auth:${userId}`)
    if (!gate.allowed) {
      return respond(res, 429, { ok: false, error: 'Too many attempts. Try again shortly.', retryAfterMs: gate.retryAfterMs })
    }

    // Signing-certificate/private-key/email config — checked only after the
    // caller is verified as an administrator and passed CSRF + rate-limit
    // controls, so the presence-only diagnostic is administrator-restricted and
    // never reveals secret contents.
    if (!cfg.signingCert.includes('BEGIN CERTIFICATE') || !cfg.signingKey.includes('PRIVATE KEY') || !cfg.userEmail) {
      return respond(res, 503, { ok: false, error: 'Tyler Stage server configuration is incomplete (signing certificate/private key/email are not set).', diagnostic: configDiagnostic(env, cfg) })
    }

    if (req.body?.checkOnly === true) {
      let cert, key
      try {
        cert = new X509Certificate(cfg.signingCert)
      } catch {
        return respond(res, 503, { ok: false, error: 'Stage signing certificate could not be parsed. Check the PEM formatting.' })
      }
      try {
        key = createPrivateKey(cfg.signingKey)
      } catch {
        return respond(res, 503, { ok: false, error: 'Stage signing private key could not be parsed. Check the PEM formatting.' })
      }
      if (!cert.checkPrivateKey(key)) {
        return respond(res, 503, { ok: false, error: 'Stage signing certificate and private key do not match.' })
      }
      return respond(res, 200, { ok: true, configured: true })
    }

    const password = String(req.body?.password || '')
    if (!password) return respond(res, 400, { ok: false, error: 'A Stage password is required.' })

    const userClient = createTylerUserServiceClient({
      http, endpoint: cfg.userEndpoint, signingCertificatePem: cfg.signingCert, signingPrivateKeyPem: cfg.signingKey, environment: 'stage',
    })
    const firmClient = createTylerFirmServiceClient({
      http, endpoint: cfg.firmEndpoint, signingCertificatePem: cfg.signingCert, signingPrivateKeyPem: cfg.signingKey, environment: 'stage',
    })

    try {
      const auth = await userClient.authenticateUser(cfg.userEmail, password)
      const header = { userName: cfg.userEmail, password: auth.passwordHash }
      const [accounts, types] = await Promise.all([
        firmClient.getPaymentAccountList(header),
        firmClient.getPaymentAccountTypeList(header),
      ])
      // Redacted: no password, no password hash, no account token, no full card number.
      return respond(res, 200, {
        ok: true,
        authenticatedAs: auth.email,
        userId: auth.userId,
        accounts: accounts.map((a) => ({
          id: a.paymentAccountId,
          name: a.accountName,
          type: a.typeCode,
          typeDescription: a.typeDescription,
          last4: a.cardLast4,
          active: a.active,
        })),
        types,
      })
    } catch (error) {
      // Map a recognized fault category to a fixed, allowlisted message; never
      // forward an arbitrary error.message (it may embed upstream text or secrets).
      const message = SAFE_CLIENT_ERRORS[error?.category] || SAFE_CLIENT_ERRORS.unexpected
      return respond(res, 502, { ok: false, error: message })
    }
  }
}

export default createTylerStageAuthHandler()
