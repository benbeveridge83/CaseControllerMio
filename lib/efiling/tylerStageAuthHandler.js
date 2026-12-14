// Server-authorized Tyler Stage authentication + payment-account probe.
//
// SECURITY MODEL (mirrors tylerSubmitApi.js):
//   - The signing certificate + private key are read ONLY from server-side
//     environment variables (Vercel secrets). They never appear in the client
//     bundle, the database, source control, or logs.
//   - The Stage password is accepted ONLY in the request body for this one call;
//     it is never persisted and never returned. It is used once to obtain the
//     PasswordHash, which is held in memory only for the UserNameHeader.
//   - The caller's Mio session is verified server-side (Bearer token), and the
//     request is refused for anyone whose verified email is not a Beveridge firm
//     account (administrator-only).
//   - The response is redacted: no password, no PasswordHash, no account tokens,
//     no full card numbers.
//   - This performs ONLY read-only operations (AuthenticateUser,
//     GetPaymentAccountList, GetPaymentAccountTypeList). No filing is submitted,
//     no e-service is triggered, and no payment is authorized.
import { createTylerUserServiceClient } from './tylerUserServiceClient.js'
import { createTylerFirmServiceClient } from './tylerFirmServiceClient.js'

const STAGE_USER_ENDPOINT = 'https://texas-stage.tylertech.cloud/EFM/EFMUserService.svc'
const STAGE_FIRM_ENDPOINT = 'https://texas-stage.tylertech.cloud/EFM/EFMFirmService.svc'

function readEnv(source = process.env) {
  return {
    signingCert: String(source.TYLER_EFM_STAGE_SIGNING_CERT || '').trim(),
    signingKey: String(source.TYLER_EFM_STAGE_SIGNING_PRIVATE_KEY || '').trim(),
    userEmail: String(source.TYLER_EFM_STAGE_USER_EMAIL || '').trim(),
    supabaseUrl: String(source.SUPABASE_URL || source.VITE_SUPABASE_URL || '').replace(/\/$/, ''),
    anonKey: String(source.SUPABASE_ANON_KEY || source.VITE_SUPABASE_ANON_KEY || ''),
    firmDomain: String(source.TYLER_STAGE_ADMIN_DOMAIN || 'beveridgelawfirm.com').trim(),
    userEndpoint: String(source.TYLER_EFM_STAGE_USER_ENDPOINT || STAGE_USER_ENDPOINT).trim(),
    firmEndpoint: String(source.TYLER_EFM_STAGE_FIRM_ENDPOINT || STAGE_FIRM_ENDPOINT).trim(),
  }
}

function respond(res, status, body) {
  return res.status(status).json(body)
}

export function createTylerStageAuthHandler({ http = fetch, env = process.env } = {}) {
  return async function handler(req, res) {
    if (req.method !== 'POST') return respond(res, 405, { ok: false, error: 'POST required.' })

    const cfg = readEnv(env)
    if (!cfg.signingCert.includes('BEGIN CERTIFICATE') || !cfg.signingKey.includes('PRIVATE KEY') || !cfg.userEmail) {
      return respond(res, 503, { ok: false, error: 'Tyler Stage server configuration is incomplete (signing certificate/private key/email are not set).' })
    }
    if (!cfg.supabaseUrl || !cfg.anonKey) {
      return respond(res, 503, { ok: false, error: 'Supabase server configuration is incomplete.' })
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
    const email = String(session?.email || '').trim().toLowerCase()
    if (!email.endsWith('@' + cfg.firmDomain.toLowerCase())) {
      return respond(res, 403, { ok: false, error: 'Administrator access required.' })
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
      return respond(res, 502, { ok: false, error: error?.message || 'Tyler Stage authentication failed.' })
    }
  }
}

export default createTylerStageAuthHandler()
