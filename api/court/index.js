// Court Records route: list portals, save/remove (encrypted) credentials, and
// dispatch model-independent court tools. Docket retrieval currently uses the
// synthetic adapter; a real Brazoria/Harris/Galveston adapter plugs into the same
// interface (direct API or Computer Use).
import { requireParalegalUser } from '../../lib/paralegal/auth.js'
import { createPortalRegistry } from '../../lib/court/portalRegistry.js'
import { createCourtCredentialStore } from '../../lib/court/credentialStore.js'
import { createCourtRetrievalStore } from '../../lib/court/retrievals.js'
import { syntheticCourtAdapter } from '../../lib/court/adapter.js'
import { extractLitigationParties } from '../../lib/court/parties.js'
import { dispatchCourtTool } from '../../lib/court/tools.js'

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  try {
    const user = await requireParalegalUser(req)
    if (req.method === 'GET') return listPortals(req, res)
    if (req.method === 'POST') return post(req, res, user)
    return res.status(405).json({ ok: false, error: 'Method not allowed.' })
  } catch (error) {
    return res.status(error.statusCode || 500).json({ ok: false, error: error.message || 'Court action failed.' })
  }
}

async function listPortals(req, res) {
  const portals = await createPortalRegistry().list()
  return res.status(200).json({ ok: true, portals })
}

async function post(req, res, user) {
  const body = req.body || {}
  if (body.action === 'save_credential') {
    await createCourtCredentialStore().save(user.id, body.portalId, body.credential || {})
    return res.status(200).json({ ok: true })
  }
  if (body.action === 'remove_credential') {
    await createCourtCredentialStore().remove(user.id, body.portalId)
    return res.status(200).json({ ok: true })
  }

  const adapter = syntheticCourtAdapter()
  const retrievals = createCourtRetrievalStore()
  const ctx = {
    listPortals: async () => createPortalRegistry().list(),
    retrieveDocket: async (args) => {
      try {
        const docket = await adapter.retrieveDocket(args)
        await retrievals.record({ userId: user.id, matterId: args.matterId, causeNumber: args.causeNumber, status: 'completed', meta: { county: args.county } })
        return docket
      } catch (error) {
        await retrievals.record({ userId: user.id, matterId: args.matterId, causeNumber: args.causeNumber, status: 'failed', error: error.message })
        throw error
      }
    },
    downloadFiling: async (documentKey, matterId) => ({ ok: true, documentKey, note: 'Portal integration pending; no real document retrieved.' }),
    extractParties: async (docket) => extractLitigationParties(docket || {}),
  }

  const result = await dispatchCourtTool(body.tool, body.args || {}, ctx)
  return res.status(200).json({ ok: true, result })
}
