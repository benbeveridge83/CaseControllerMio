// Lightweight Vercel OIDC token reader.
//
// Vercel delivers the OIDC token to deployed Functions in the `x-vercel-oidc-token`
// REQUEST HEADER (set by the Vercel runtime when OIDC is enabled), with a
// `VERCEL_OIDC_TOKEN` environment fallback. The official @vercel/oidc SDK reads the
// same header via `globalThis[Symbol.for("@vercel/request-context")]`; we replicate
// that here so we don't have to pull in the SDK's heavy Vercel CLI dependencies.
//
// IMPORTANT: do NOT assume OIDC is disabled merely because the `OIDC_TOKEN_URL`
// environment variable is absent — the header is the source of truth at runtime.

const REQUEST_CONTEXT_SYMBOL = Symbol.for('@vercel/request-context')

export function readVercelOidcToken(env = process.env) {
  // 1) The request header, populated by the Vercel runtime for each request.
  try {
    const ctx = globalThis[REQUEST_CONTEXT_SYMBOL]?.get?.()
    const header = ctx?.headers?.['x-vercel-oidc-token']
    if (header) return String(header).trim()
  } catch {
    // ignore — fall through to the env fallback
  }
  // 2) The environment fallback (build-time / local edge cases).
  return String(env.VERCEL_OIDC_TOKEN || '').trim()
}
