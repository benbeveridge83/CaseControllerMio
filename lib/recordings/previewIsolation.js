// Fail closed before auth, provider resolution, OAuth callbacks, sync or storage
// access in Vercel previews. These previews may inherit production frontend
// settings; the existing paralegal pilot gate does not cover this handler.
function canonicalSupabaseHost(value) {
  try {
    const u = new URL(value)
    if (u.protocol !== 'https:' || u.port || u.username || u.password ||
        u.pathname !== '/' || u.search || u.hash ||
        !/^[a-z0-9]{20}\.supabase\.co$/.test(u.hostname)) return null
    return u.hostname
  } catch { return null }
}
export function isIsolatedRecordingsPreview(env = process.env) {
  if (env.VERCEL_ENV !== 'preview') return false
  const staging = canonicalSupabaseHost(env.RECORDINGS_STAGING_SUPABASE_URL)
  const production = canonicalSupabaseHost(env.RECORDINGS_PRODUCTION_SUPABASE_URL)
  if (!staging || !production || staging === production ||
      staging === 'gcsqcaxmcayhbtacdnmz.supabase.co') return false
  return [env.SUPABASE_URL,env.VITE_SUPABASE_URL].every(url=>canonicalSupabaseHost(url)===staging)
}
export function assertRecordingsPreviewIsolation(env = process.env) {
  if (env.VERCEL_ENV === 'preview' && !isIsolatedRecordingsPreview(env))
    throw Object.assign(new Error('Recordings preview requires an isolated staging database.'), {statusCode:503,code:'RECORDINGS_PREVIEW_ISOLATION'})
}
