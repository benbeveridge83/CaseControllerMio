// Public project configuration only. Never put service-role or provider keys here.
//
// The Supabase project is resolved from the ENVIRONMENT so the Paralegal Preview
// can target the isolated testing branch. On the client, Vite statically replaces
// `import.meta.env.VITE_*`; on the server, `process.env` is the source of truth.
// If neither is set, the exports are empty strings so callers FAIL CLOSED rather
// than falling back to a hardcoded production URL.

let clientUrl = ''
let clientKey = ''
try {
  clientUrl = import.meta.env.VITE_SUPABASE_URL || ''
  clientKey = import.meta.env.VITE_SUPABASE_ANON_KEY || ''
} catch {}

function readEnv(key) {
  try { if (typeof process !== 'undefined' && process.env && process.env[key]) return process.env[key] } catch {}
  return ''
}

export const PUBLIC_SUPABASE_URL = clientUrl || readEnv('SUPABASE_URL') || readEnv('VITE_SUPABASE_URL') || readEnv('NEXT_PUBLIC_SUPABASE_URL')
export const PUBLIC_SUPABASE_KEY = clientKey || readEnv('SUPABASE_ANON_KEY') || readEnv('VITE_SUPABASE_ANON_KEY') || readEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY')

// The isolated testing branch the Paralegal Preview must target.
export const TESTING_SUPABASE_REF = 'gcsqcaxmcayhbtacdnmz'

// Exact hostname validation: the resolved URL must be precisely
// <ref>.supabase.co — a loose substring match would accept a malicious host.
export function isTestingSupabase(url = '') {
  try {
    return new URL(String(url)).hostname === `${TESTING_SUPABASE_REF}.supabase.co`
  } catch {
    return false
  }
}


