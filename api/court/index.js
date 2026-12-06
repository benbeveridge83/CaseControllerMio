// Court Records route: list portals, save/remove (encrypted) credentials, and
// dispatch model-independent court tools. Docket retrieval currently uses the
// synthetic adapter; a real Brazoria/Harris/Galveston adapter plugs into the same
// interface (direct API or Computer Use). Party writes are review-gated: propose
// first, then apply only what the user approves.
import { createClient } from '@supabase/supabase-js'
import { requireParalegalUser } from '../../lib/paralegal/auth.js'
import { createPortalRegistry } from '../../lib/court/portalRegistry.js'
import { createCourtCredentialStore, courtCredentialKeyConfigured } from '../../lib/court/credentialStore.js'
import { createCourtRetrievalStore } from '../../lib/court/retrievals.js'
import { createCourtMonitoringStore } from '../../lib/court/monitoring.js'
import { syntheticCourtAdapter } from '../../lib/court/adapter.js'
import { extractLitigationParties } from '../../lib/court/parties.js'
import { proposePartyChanges, applyApprovedChanges } from '../../lib/court/partyWrite.js'
import { dedupeFilings } from '../../lib/court/filings.js'
import { dispatchCourtTool } from '../../lib/court/tools.js'
import { assertMatterAccess } from '../../lib/paralegal/matterAccess.js'
import { PUBLIC_SUPABASE_URL } from '../../src/mioSupabasePublic.js'

function serviceDb(env = process.env) {
  const url = env.SUPABASE_URL || env.VITE_SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || PUBLIC_SUPABASE_URL
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !serviceKey) throw Object.assign(new Error('Supabase service role is not configured for court actions.'), { code: 'COURT_SERVICE_NOT_CONFIGURED' })
  return createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  try {
    const user = await requireParalegalUser(req)
    if (req.method === 'GET') return listPortals(req, res, user)
    if (req.method === 'POST') return post(req, res, user)
    return res.status(405).json({ ok: false, error: 'Method not allowed.' })
  } catch (error) {
    return res.status(error.statusCode || 500).json({ ok: false, error: error.message || 'Court action failed.' })
  }
}

async function listPortals(req, res, user) {
  const portals = await createPortalRegistry().listWithKnowledge()
  const keyConfigured = courtCredentialKeyConfigured()
  const credentialIds = keyConfigured ? await createCourtCredentialStore().listPortalIds(user.id) : []
  const withCredentials = portals.map((portal) => ({ ...portal, hasCredential: credentialIds.includes(portal.id) }))
  return res.status(200).json({ ok: true, portals: withCredentials, credentialKeyConfigured: keyConfigured })
}

async function post(req, res, user) {
  const body = req.body || {}
  const creds = createCourtCredentialStore()
  const registry = createPortalRegistry()
  const retrievals = createCourtRetrievalStore()
  const monitoring = createCourtMonitoringStore()

  if (body.action === 'save_credential') {
    await creds.save(user.id, body.portalId, body.credential || {})
    return res.status(200).json({ ok: true })
  }
  if (body.action === 'remove_credential') {
    await creds.remove(user.id, body.portalId)
    return res.status(200).json({ ok: true })
  }
  if (body.action === 'test_credential') {
    const has = (await creds.listPortalIds(user.id)).includes(body.portalId)
    return res.status(200).json({ ok: true, verified: false, stored: has, note: 'Portal connection pending; credential is stored encrypted but not yet verified against the portal.' })
  }
  if (body.action === 'propose_parties') {
    const existing = await readMatterLitigationParties(body.matterId)
    const proposal = proposePartyChanges(body.extracted || [], existing)
    return res.status(200).json({ ok: true, ...proposal })
  }
  if (body.action === 'apply_parties') {
    const existing = await readMatterLitigationParties(body.matterId)
    const next = applyApprovedChanges(existing, { additions: body.additions || [], updates: body.updates || [] })
    await writeMatterLitigationParties(body.matterId, next)
    return res.status(200).json({ ok: true, parties: next })
  }

  const adapter = syntheticCourtAdapter()
  const ctx = {
    listPortals: async () => registry.list(),
    retrieveDocket: async (args) => {
      try {
        await assertMatterAccess(serviceDb(), args.matterId)
        const docket = await adapter.retrieveDocket(args)
        const entries = Array.isArray(docket?.entries) ? docket.entries : []
        let fresh = entries
        let duplicates = []
        if (args.mode === 'missing') {
          const existing = await retrievals.listDocumentKeys(user.id, args.matterId)
          const dedup = dedupeFilings(entries, existing)
          fresh = dedup.fresh
          duplicates = dedup.duplicates
        }
        for (const entry of fresh) {
          await retrievals.record({ userId: user.id, matterId: args.matterId, causeNumber: args.causeNumber, documentKey: entry.documentKey || entry.key || '', status: 'completed', meta: { county: args.county, mode: args.mode || 'all' } })
        }
        return { ...docket, fresh, duplicates, mode: args.mode || 'all' }
      } catch (error) {
        await retrievals.record({ userId: user.id, matterId: args.matterId, causeNumber: args.causeNumber, status: 'failed', error: error.message })
        throw error
      }
    },
    downloadFiling: async (documentKey, matterId) => ({ ok: true, documentKey, note: 'Portal integration pending; no real document retrieved.' }),
    extractParties: async (docket) => extractLitigationParties(docket || {}),
    applyParties: async (args) => {
      const existing = await readMatterLitigationParties(args.matterId)
      const next = applyApprovedChanges(existing, { additions: args.additions || [], updates: args.updates || [] })
      await writeMatterLitigationParties(args.matterId, next)
      return { parties: next }
    },
    listMonitoring: async () => monitoring.list(user.id),
    saveMonitoring: async (args) => { await assertMatterAccess(serviceDb(), args.matterId); return monitoring.save(user.id, args) },
    removeMonitoring: async (id) => monitoring.remove(user.id, id),
  }

  const result = await dispatchCourtTool(body.tool, body.args || {}, ctx)
  return res.status(200).json({ ok: true, result })
}

async function readMatterLitigationParties(matterId) {
  if (!matterId) return []
  const db = serviceDb()
  const { data, error } = await db.from('matters').select('extra_info').eq('id', matterId).maybeSingle()
  if (error) throw Object.assign(new Error('Could not read matter parties.'), { code: 'COURT_MATTER_READ_FAILED', cause: error })
  const info = data?.extra_info || {}
  return Array.isArray(info.litigation_parties) ? info.litigation_parties : []
}

async function writeMatterLitigationParties(matterId, parties) {
  if (!matterId) throw Object.assign(new Error('A matter id is required to apply party changes.'), { code: 'COURT_MATTER_ID_REQUIRED' })
  const db = serviceDb()
  await assertMatterAccess(db, matterId)
  const { data, error: readError } = await db.from('matters').select('extra_info').eq('id', matterId).maybeSingle()
  if (readError) throw Object.assign(new Error('Could not read matter before party write.'), { code: 'COURT_MATTER_READ_FAILED', cause: readError })
  const current = data?.extra_info || {}
  const { error } = await db.from('matters').update({ extra_info: { ...current, litigation_parties: parties } }).eq('id', matterId)
  if (error) throw Object.assign(new Error('Could not write matter parties.'), { code: 'COURT_MATTER_WRITE_FAILED', cause: error })
  return true
}
