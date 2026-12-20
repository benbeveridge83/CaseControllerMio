// Safe testing mode for the Paralegal.
//
// When enabled, the Paralegal may operate against the isolated synthetic
// database but must NOT send actual emails or reach real court, Outlook, or
// OneDrive accounts. External adapters are short-circuited with synthetic
// results instead.
//
// Default behavior: safe testing mode is ON whenever the resolved Supabase URL
// is the isolated testing branch (gcsqcaxmcayhbtacdnmz.supabase.co). It can be
// forced with PARALEGAL_SAFE_TESTING_MODE=true/false for local or CI runs.

import { isTestingSupabase } from '../../src/mioSupabasePublic.js'

const TRUTHY = new Set(['1', 'true', 'yes', 'on'])
const FALSY = new Set(['0', 'false', 'no', 'off'])

export function isSafeTestingMode(env = process.env) {
  const flag = String(env?.PARALEGAL_SAFE_TESTING_MODE || '').trim().toLowerCase()
  if (TRUTHY.has(flag)) return true
  if (FALSY.has(flag)) return false
  const url = String(env?.SUPABASE_URL || env?.VITE_SUPABASE_URL || env?.NEXT_PUBLIC_SUPABASE_URL || '')
  return isTestingSupabase(url)
}

export function safeTestingReason(env = process.env) {
  const flag = String(env?.PARALEGAL_SAFE_TESTING_MODE || '').trim().toLowerCase()
  if (TRUTHY.has(flag)) return 'forced'
  if (FALSY.has(flag)) return 'disabled'
  return isTestingSupabase(env?.SUPABASE_URL || env?.VITE_SUPABASE_URL || env?.NEXT_PUBLIC_SUPABASE_URL || '') ? 'testing-branch' : 'off'
}
