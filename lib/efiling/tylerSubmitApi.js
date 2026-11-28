// Server-authorized Tyler e-filing submit HTTP handler.
// Routed through the consolidated /api/auth/callback Vercel function
// (integration=tyler_efm_submit) to stay within the Hobby function budget.
//
// SECURITY: verifies the caller's Mio session server-side, authorizes the
// matter through the caller's own session (so RLS applies), and fetches the
// document with the service-role client. A client-supplied ownerId is never
// trusted. This is a Stage-disabled dry run: it never calls Tyler.
import { createClient } from '@supabase/supabase-js'
import { retrieveAuthorizedTylerDocument } from './tylerDocumentRetrieval.js'
import { createTylerSubmitService } from './tylerSubmitService.js'

function readEnv(source = process.env) {
  const url = String(source.SUPABASE_URL || source.VITE_SUPABASE_URL || '').replace(/\/$/, '')
  const anonKey = source.SUPABASE_ANON_KEY || source.VITE_SUPABASE_ANON_KEY || ''
  const serviceKey = source.SUPABASE_SERVICE_ROLE_KEY || ''
  return { url, anonKey, serviceKey }
}

function respond(res, status, body) {
  return res.status(status).json(body)
}

// Factory so a test can inject fetch/createClient/env and exercise the full
// HTTP handler (the endpoint dry run) without a live Supabase or Tyler.
export function createTylerSubmitApiHandler({ fetchImpl = fetch, createClientImpl = createClient, env = process.env } = {}) {
  return async function handler(req, res) {
    if (req.method !== 'POST') return respond(res, 405, { ok: false, error: 'POST required.' })

    const { url, anonKey, serviceKey } = readEnv(env)
    if (!url || !anonKey || !serviceKey)
      return respond(res, 503, { ok: false, error: 'E-filing server configuration is incomplete.' })

    const authorization = String(req.headers?.authorization || '')
    const token = authorization.replace(/^Bearer\s+/i, '').trim()
    if (!token) return respond(res, 401, { ok: false, error: 'Missing Mio session token.' })

    // 1. Verify the session. The ownerId used downstream is auth.uid(), never the body.
    const verify = await fetchImpl(`${url}/auth/v1/user`, { headers: { Authorization: `Bearer ${token}`, apikey: anonKey } })
    if (!verify.ok) return respond(res, 401, { ok: false, error: 'Your Mio session could not be verified.' })
    const session = await verify.json().catch(() => ({}))
    const userId = session?.id
    if (!userId) return respond(res, 401, { ok: false, error: 'Your Mio session could not be verified.' })

    const body = req.body || {}
    const draft = body.draft || {}
    const environment = body.environment === 'production' ? 'production' : 'stage'
    const idempotencyKey = String(body.idempotencyKey || '')

    const userClient = createClientImpl(url, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const serviceClient = createClientImpl(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })

    const service = createTylerSubmitService({
      authorizeMatter: async ({ matterId }) => {
        const query = await userClient.from('matters').select('id').eq('id', matterId).maybeSingle()
        if (query.error || !query.data) throw new Error('You are not authorized for this matter.')
      },
      // Resolve the document from the server-side record scoped to the authorized
      // matter. The caller's path/digest are never used as authority.
      resolveDocument: async ({ documentId, matterId }) => {
        const { data, error } = await serviceClient
          .from('mio_documents')
          .select('payload, file_name')
          .eq('id', documentId)
          .eq('matter_id', matterId)
          .maybeSingle()
        if (error || !data) throw new Error('Document not found for this matter.')
        const payload = data.payload || {}
        const path = String(payload.file_path || payload.path || payload.storage_path || '')
        if (!path) throw new Error('The document record has no storage path.')
        return {
          path,
          sha256: typeof payload.sha256 === 'string' ? payload.sha256 : undefined,
          byteLength: payload.file_size ?? payload.byte_length ?? payload.byteLength,
        }
      },
      retrieveDocument: (ref) => retrieveAuthorizedTylerDocument(serviceClient, {
        path: ref.path,
        expectedSha256: ref.sha256,
        expectedByteLength: ref.byteLength,
      }),
    })

    try {
      const result = await service.submit({ draft, ownerId: userId, environment, idempotencyKey })
      return respond(res, 200, { ok: true, ...result })
    } catch (error) {
      return respond(res, 400, { ok: false, error: error?.message || 'E-filing submit could not be completed.' })
    }
  }
}

export default createTylerSubmitApiHandler()

