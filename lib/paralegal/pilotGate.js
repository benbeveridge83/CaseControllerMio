// Production pilot gate for the Paralegal.
//
// The Paralegal is fail-closed to the isolated testing branch by default. Running
// against a real (non-testing) Supabase project requires ALL of:
//   1. PARALEGAL_PRODUCTION_ENABLED=true                       (kill switch)
//   2. a non-empty PARALEGAL_PILOT_ATTORNEYS allowlist          (mandatory)
//   3. the Supabase URL to exactly match PARALEGAL_PRODUCTION_SUPABASE_URL
//   4. AI_ZERO_DATA_RETENTION=true with an allowlisted zero-retention vendor
//   5. AI Gateway-only routing (direct-provider fallback is forbidden)
//   6. the DB-backed emergency disable row is not set (mio_paralegal_pilot_state)
//
// Unsetting the env flag, emptying the allowlist, or marking the pilot-state row
// disabled all stop production requests immediately — no redeploy is required for
// the DB-backed disable.

import { CONFIDENTIAL_PROVIDERS } from './providers.js'

export function isProductionPilotEnabled(env = process.env) {
  return String(env.PARALEGAL_PRODUCTION_ENABLED || '').trim().toLowerCase() === 'true'
}

export function pilotAttorneyAllowlist(env = process.env) {
  return String(env.PARALEGAL_PILOT_ATTORNEYS || '').split(/[,\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean)
}

export function isPilotAttorneyAllowlistConfigured(env = process.env) {
  return pilotAttorneyAllowlist(env).length > 0
}

// Fail closed: an empty allowlist authorizes nobody. Production requires a
// non-empty allowlist; testing applies the allowlist only when one is configured
// (see requireParalegalUser), so this function never silently allows production.
export function isPilotAttorney(user, env = process.env) {
  const list = pilotAttorneyAllowlist(env)
  if (!list.length) return false
  return list.includes(String(user?.email || '').trim().toLowerCase())
}

// The exact production Supabase target(s) the Paralegal may run against. Empty
// means no production target is authorized (fail closed).
export function productionSupabaseUrls(env = process.env) {
  return String(env.PARALEGAL_PRODUCTION_SUPABASE_URL || '')
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

// Exact hostname validation: the resolved URL must precisely match an allowlisted
// production project. A loose match would accept a lookalike host.
export function isProductionSupabase(url = '', env = process.env) {
  const allowed = productionSupabaseUrls(env)
  if (!allowed.length) return false
  let hostname
  try { hostname = new URL(String(url)).hostname } catch { return false }
  return allowed.some((u) => {
    try { return new URL(u).hostname === hostname } catch { return false }
  })
}

// Confidentiality requires zero-data-retention AND an allowlisted vendor. This is
// a necessary but not sufficient condition — callers must also verify the request
// routes through the AI Gateway (see assertGatewayEnforcement).
export function isConfidentialProviderConfigured(env = process.env, resolvedConfig = {}) {
  const zeroRetention = String(env.AI_ZERO_DATA_RETENTION || '').trim() === 'true' || String(env.AI_ZERO_DATA_RETENTION || '').trim() === '1'
  return zeroRetention && CONFIDENTIAL_PROVIDERS.includes(String(resolvedConfig.provider || ''))
}

// Verify actual AI Gateway enforcement rather than trusting a flag or a provider
// name alone. Confidential case data must route through the Vercel AI Gateway
// (gateway_api_key or oidc) so zero-data-retention/no-training is applied by the
// gateway itself; a direct provider key would bypass that enforcement.
export function assertGatewayEnforcement(resolvedConfig = {}, auth = {}) {
  const mode = auth?.mode || ''
  if (mode !== 'gateway_api_key' && mode !== 'oidc') {
    throw Object.assign(new Error('Confidential case data requires AI Gateway routing; direct-provider fallback is not permitted.'), { code: 'GATEWAY_REQUIRED', statusCode: 503 })
  }
  if (!resolvedConfig.zeroRetention) {
    throw Object.assign(new Error('Zero-data-retention is not enabled for this environment.'), { code: 'ZDR_REQUIRED', statusCode: 503 })
  }
  if (!CONFIDENTIAL_PROVIDERS.includes(String(resolvedConfig.provider || ''))) {
    throw Object.assign(new Error(`Provider "${resolvedConfig.provider}" has not been approved for zero-data-retention/no-training.`), { code: 'PROVIDER_CONFIDENTIALITY_REJECTED', statusCode: 503 })
  }
  return true
}

// DB-backed emergency disable. When the pilot-state row is marked disabled, all
// requests stop immediately without a redeploy. A read failure also fails closed.
export async function isPilotDisabledByDb(db) {
  if (!db) return true
  try {
    const { data, error } = await db.from('mio_paralegal_pilot_state').select('disabled').eq('id', true).maybeSingle()
    if (error) return true
    // A missing pilot-state record means the migration was not applied — fail closed.
    if (!data) return true
    return Boolean(data.disabled)
  } catch {
    return true
  }
}

