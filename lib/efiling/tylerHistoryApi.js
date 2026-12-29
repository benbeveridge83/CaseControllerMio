// Read-only Tyler filing-history endpoint (SERVER ONLY).
//
// Dispatched through api/auth/callback.js (integration 'tyler_history') via a
// vercel.json rewrite, so it adds NO new serverless function (Mio stays under the
// Vercel 12-function limit). Production access is DISABLED by default (503) until
// TYLER_PRODUCTION_HISTORY_ENABLED === 'true'. Read-only: only GetFilingList is
// reachable — no filing, e-service, or payment.
//
// Gate order mirrors tylerStageAuthHandler: POST -> supabase config -> production
// admin allowlist -> session verify -> admin check -> Origin/CSRF -> rate limit ->
// production-credentials check -> GetFilingList.
import { createTylerHistoryProvider } from '../../src/efiling/mioEfilingTylerHistoryProvider.js'

// Allowlisted, sanitized client-facing error messages (never raw upstream text).
const SAFE_CLIENT_ERRORS = Object.freeze({
  soap_fault: 'Tyler returned a SOAP fault.',
  tyler_error: 'Tyler returned an error.',
  transport: 'Tyler could not be reached.',
  authentication: 'Tyler authentication failed.',
  unexpected: 'Tyler request failed.',
})

const MAX_PAGE_SIZE = 100
const ALLOWED_CRITERIA = Object.freeze(['startDate', 'endDate', 'caseNumber', 'pageSize'])

// Approved filing metadata returned to the history viewer. Each row is projected
// onto this allowlist so unexpected nested fields and internal identifiers never
// reach the browser. (GetFilingList is list-only: documents, fees, and service
// recipients arrive via the separate GetFilingStatus detail call, not here.)
const FILING_FIELD_ALLOWLIST = Object.freeze([
  'filingId', 'envelopeId', 'caseNumber', 'caseTitle', 'court',
  'filingDescription', 'filerName', 'filingProvider',
  'filedDate', 'status', 'statusText',
  'assessedCents', 'paidCents', 'paymentRecorded',
])

function projectFilingRow(row) {
  const out = {}
  if (row && typeof row === 'object') {
    for (const key of FILING_FIELD_ALLOWLIST) if (key in row) out[key] = row[key]
  }
  return Object.freeze(out)
}

function parseAllowlist(value = '') {
  return String(value || '').split(/[\s,]+/).map((s) => s.trim().toLowerCase()).filter(Boolean)
}

function assertDate(value) {
  const s = String(value || '').trim()
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (!m) throw Object.assign(new Error('Invalid date.'), { category: 'tyler_error' })
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  const d = new Date(Date.UTC(year, month - 1, day))
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    throw Object.assign(new Error('Invalid date.'), { category: 'tyler_error' })
  }
  return s
}

// Whitelist the request body to read-only query criteria and bound the result
// size, so an arbitrary body cannot widen the date range or page unboundedly.
function parseCriteria(body) {
  if (body == null) return {}
  if (typeof body !== 'object' || Array.isArray(body)) throw Object.assign(new Error('Invalid request body.'), { category: 'tyler_error' })
  const out = {}
  for (const key of Object.keys(body)) {
    if (!ALLOWED_CRITERIA.includes(key)) throw Object.assign(new Error('Invalid request body.'), { category: 'tyler_error' })
  }
  if (body.startDate !== undefined) out.startDate = assertDate(body.startDate)
  if (body.endDate !== undefined) out.endDate = assertDate(body.endDate)
  if (out.startDate && out.endDate && out.endDate < out.startDate) throw Object.assign(new Error('Invalid date range.'), { category: 'tyler_error' })
  if (body.caseNumber !== undefined) out.caseNumber = String(body.caseNumber).slice(0, 64)
  if (body.pageSize !== undefined) {
    const n = Number(body.pageSize)
    if (!Number.isInteger(n) || n < 1 || n > MAX_PAGE_SIZE) throw Object.assign(new Error('Invalid page size.'), { category: 'tyler_error' })
    out.pageSize = n
  }
  return out
}

export function createTylerHistoryHandler({ http = fetch, env = process.env, rateLimiter, retrieve = null } = {}) {
  return async function handler(req, res) {
    if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'POST required.' })

    // Fail closed by default: production history is disabled until explicitly enabled.
    if (String(env.TYLER_PRODUCTION_HISTORY_ENABLED || '') !== 'true') {
      return res.status(503).json({ ok: false, error: 'Production filing history is disabled.' })
    }

    const supabaseUrl = String(env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').replace(/\/$/, '')
    const anonKey = String(env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || '')
    if (!supabaseUrl || !anonKey) return res.status(503).json({ ok: false, error: 'Supabase configuration is incomplete.' })

    const adminEmails = parseAllowlist(env.TYLER_PRODUCTION_ADMIN_EMAILS)
    if (adminEmails.length === 0) return res.status(503).json({ ok: false, error: 'Administrator allowlist is not configured.' })

    // Server-side session verification (never trust a client-supplied id).
    const token = String(req.headers?.authorization || '').replace(/^Bearer\s+/i, '').trim()
    if (!token) return res.status(401).json({ ok: false, error: 'Missing session token.' })
    const verify = await http(`${supabaseUrl}/auth/v1/user`, { headers: { Authorization: `Bearer ${token}`, apikey: anonKey } })
    if (!verify.ok) return res.status(401).json({ ok: false, error: 'Session could not be verified.' })
    const session = await verify.json().catch(() => ({}))
    const email = String(session?.email || '').trim().toLowerCase()
    if (!session?.id) return res.status(401).json({ ok: false, error: 'Session could not be verified.' })
    if (!adminEmails.includes(email)) return res.status(403).json({ ok: false, error: 'Administrator access required.' })

    // Origin/CSRF — mandatory. Missing, malformed, or unlisted origins fail closed.
    const origin = String(req.headers?.origin || '').trim().toLowerCase()
    const allowedOrigins = parseAllowlist(env.TYLER_PRODUCTION_ADMIN_ORIGINS)
    if (!allowedOrigins.length || !origin || !allowedOrigins.includes(origin)) return res.status(403).json({ ok: false, error: 'Request origin is not allowed.' })

    // Rate limit — mandatory. Fail closed if no limiter is configured.
    if (!rateLimiter) return res.status(503).json({ ok: false, error: 'Rate limiting is not configured.' })
    const gate = rateLimiter.allow(`tyler-history:${session.id}`)
    if (!gate.allowed) return res.status(429).json({ ok: false, error: 'Too many attempts.', retryAfterMs: gate.retryAfterMs })

    // Validate the request body (client error -> 400, not an upstream 502).
    let criteria
    try {
      criteria = parseCriteria(req.body)
    } catch {
      return res.status(400).json({ ok: false, error: 'Invalid request body.' })
    }

    try {
      if (!retrieve) throw new Error('History retrieval is not configured.')
      const result = await retrieve(criteria)
      const all = Array.isArray(result?.filings) ? result.filings : []
      const limit = criteria.pageSize ?? MAX_PAGE_SIZE
      const truncated = all.length > limit
      const filings = all.slice(0, limit).map(projectFilingRow)
      return res.status(200).json({
        ok: true,
        source: String(result?.source || ''),
        syncedAt: String(result?.syncedAt || ''),
        filings,
        // No false completeness: at/below the cap is "unknown" because Tyler may
        // apply its own server-side limit; only a locally-observed overflow is
        // known to be "partial". There is intentionally no "complete" value.
        incomplete: truncated ? true : null,
        completeness: truncated ? 'partial' : 'unknown',
      })
    } catch (error) {
      const message = Object.hasOwn(SAFE_CLIENT_ERRORS, error?.category) ? SAFE_CLIENT_ERRORS[error.category] : SAFE_CLIENT_ERRORS.unexpected
      return res.status(502).json({ ok: false, error: message })
    }
  }
}

// Build the production retrieval path: AuthenticateUser as the production filing
// account, then GetFilingList with the resulting PasswordHash. `userClient` and
// `retrieval` are injectable so the path is testable with mocks (no live call).
export function buildProductionRetrieve(env, { userClient, retrieval } = {}) {
  const userEmail = String(env.TYLER_PRODUCTION_USER_EMAIL || '').trim()
  const userPassword = String(env.TYLER_PRODUCTION_PASSWORD || '').trim()
  return async (criteria) => {
    if (!userClient || !retrieval || !userEmail || !userPassword) {
      const err = new Error('Production authentication is not configured.')
      err.category = 'authentication'
      throw err
    }
    const auth = await userClient.authenticateUser(userEmail, userPassword)
    const provider = createTylerHistoryProvider({
      retrieval,
      userNameHeader: { userName: userEmail, password: auth.passwordHash },
    })
    return provider.getFirmFilingHistory(criteria)
  }
}

// Memoized rate limiter — created ONCE so the token bucket persists across
// requests. A fresh limiter per request would defeat rate limiting.
let _limiterPromise = null
function getLimiter() {
  if (!_limiterPromise) {
    _limiterPromise = import('./tylerRateLimit.js').then(({ createTokenBucketRateLimiter }) => createTokenBucketRateLimiter({ capacity: 5, refillPerSecond: 1 / 60 }))
  }
  return _limiterPromise
}

// Build the production SOAP clients (AuthenticateUser + GetFilingList). Injectable.
export function buildProductionClients(env, { createTylerUserServiceClient, createTylerDataRetrievalClient, http = fetch } = {}) {
  const cert = String(env.TYLER_PRODUCTION_SIGNING_CERT || '').trim()
  const key = String(env.TYLER_PRODUCTION_SIGNING_PRIVATE_KEY || '').trim()
  const userClient = createTylerUserServiceClient({ http, endpoint: String(env.TYLER_PRODUCTION_USER_ENDPOINT || '').trim(), signingCertificatePem: cert, signingPrivateKeyPem: key, environment: 'production' })
  const retrieval = createTylerDataRetrievalClient({ http, endpoint: String(env.TYLER_PRODUCTION_FILING_ENDPOINT || '').trim(), signingCertificatePem: cert, signingPrivateKeyPem: key, environment: 'production' })
  return { userClient, retrieval }
}

// Assemble the default handler with a persistent limiter + a lazy client factory.
// `clientFactory` runs only after the feature-flag, authorization, Origin, and
// rate-limit gates pass, so disabled/unauthorized requests never initialize
// production SOAP clients. Injectable so the default path is testable with mocks.
export function createDefaultTylerHistoryHandler(env, { limiter, clientFactory, http = fetch } = {}) {
  let retrievePromise = null
  const lazyRetrieve = (criteria) => {
    if (!retrievePromise) {
      retrievePromise = Promise.resolve(clientFactory()).then((clients) => buildProductionRetrieve(env, clients))
    }
    return retrievePromise.then((retrieve) => retrieve(criteria))
  }
  return createTylerHistoryHandler({ http, env, rateLimiter: limiter, retrieve: lazyRetrieve })
}

// Default export for api/auth/callback.js dispatch.
export default async function tylerHistory(req, res) {
  const env = process.env
  const [{ createTylerUserServiceClient }, { createTylerDataRetrievalClient }, limiter] = await Promise.all([
    import('./tylerUserServiceClient.js'),
    import('./tylerDataRetrieval.js'),
    getLimiter(),
  ])
  const clientFactory = () => buildProductionClients(env, { createTylerUserServiceClient, createTylerDataRetrievalClient })
  return createDefaultTylerHistoryHandler(env, { limiter, clientFactory })(req, res)
}