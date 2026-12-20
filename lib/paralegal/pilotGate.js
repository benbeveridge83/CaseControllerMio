// Production pilot gate for the Paralegal.
//
// The Paralegal is fail-closed to the isolated testing branch by default. To run
// against a real (non-testing) Supabase project, PARALEGAL_PRODUCTION_ENABLED must
// be explicitly "true", the AI provider must be a zero-data-retention/no-training
// allowlisted vendor, and (optionally) an attorney allowlist restricts who may use
// it. Unsetting the flag is the emergency disable.

import { CONFIDENTIAL_PROVIDERS } from './providers.js'

export function isProductionPilotEnabled(env = process.env) {
  return String(env.PARALEGAL_PRODUCTION_ENABLED || '').trim().toLowerCase() === 'true'
}

export function pilotAttorneyAllowlist(env = process.env) {
  return String(env.PARALEGAL_PILOT_ATTORNEYS || '').split(/[,\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean)
}

export function isPilotAttorney(user, env = process.env) {
  const list = pilotAttorneyAllowlist(env)
  if (!list.length) return true
  return list.includes(String(user?.email || '').trim().toLowerCase())
}

// Production requires zero-data-retention enforced AND an allowlisted vendor.
export function isConfidentialProviderConfigured(env = process.env, resolvedConfig = {}) {
  const zeroRetention = String(env.AI_ZERO_DATA_RETENTION || '').trim() === 'true' || String(env.AI_ZERO_DATA_RETENTION || '').trim() === '1'
  return zeroRetention && CONFIDENTIAL_PROVIDERS.includes(String(resolvedConfig.provider || ''))
}
