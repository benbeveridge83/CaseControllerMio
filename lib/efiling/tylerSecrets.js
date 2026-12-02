// Validated, non-logging loading of Tyler e-filing secrets (SERVER ONLY).
//
// Secrets are read from environment variables only and are never logged. The
// key-rotation helper accepts an allowlist of SHA-256 certificate fingerprints
// so a new signing certificate can be added before the old one is retired.

export function loadTylerSecrets(env = process.env) {
  const signingCert = env.TYLER_EFM_STAGE_SIGNING_CERT || env.TYLER_EFM_PRODUCTION_SIGNING_CERT || ''
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY || ''
  const supabaseUrl = env.SUPABASE_URL || env.VITE_SUPABASE_URL || ''
  return Object.freeze({
    // Only booleans are returned; no secret value ever leaves this function.
    signingCertificateConfigured: Boolean(signingCert),
    supabaseServiceRoleConfigured: Boolean(supabaseUrl && serviceRoleKey),
  })
}

export function createTylerCertificateAllowlist(fingerprints = []) {
  const set = new Set()
  for (const fp of fingerprints) {
    const hex = String(fp || '').replaceAll(':', '').toLowerCase()
    if (!/^[a-f0-9]{64}$/.test(hex)) throw new Error('Invalid certificate SHA-256 fingerprint in allowlist.')
    set.add(hex)
  }
  return Object.freeze({
    has(fingerprint) {
      const hex = String(fingerprint || '').replaceAll(':', '').toLowerCase()
      return set.has(hex)
    },
    size: set.size,
  })
}

// Read the environment-scoped certificate SHA-256 allowlist for one Tyler
// environment. Merges the rotating allowlist (comma/whitespace separated) with
// the single legacy pin, deduplicates, and validates every fingerprint. Returns
// a frozen array or null when no pin is configured.
export function readTylerCertificatePinAllowlist(environment, env = process.env) {
  if (!['stage', 'production'].includes(environment)) throw new Error('A valid Tyler environment is required.')
  const base = environment === 'production'
    ? 'TYLER_EFM_PRODUCTION_SIGNING_CERT_SHA256'
    : 'TYLER_EFM_STAGE_SIGNING_CERT_SHA256'
  const rawAllowlist = env[`${base}_ALLOWLIST`] || ''
  const single = env[base] || ''
  const seen = new Set()
  for (const part of [...String(rawAllowlist).split(/[\s,]+/), single]) {
    const token = String(part || '').trim()
    if (!token) continue
    const hex = token.replaceAll(':', '').toLowerCase()
    if (!/^[a-f0-9]{64}$/.test(hex)) throw new Error('Invalid certificate SHA-256 fingerprint in allowlist.')
    seen.add(hex)
  }
  return seen.size > 0 ? Object.freeze([...seen]) : null
}

