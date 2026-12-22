// Scheduled recordings sync (Vercel cron).
//
// Runs the incremental provider sync with duplicate prevention via the service
// role — there is no user session on a cron request. Invocation is gated by the
// shared Vercel `CRON_SECRET` (sent in the Authorization header) so the endpoint
// cannot be triggered by anonymous callers. Phase B uses mock adapters + the
// synthetic directory; real connectors replace them behind approved credentials.

import { createRecordingStore } from '../../lib/recordings/store.js'
import { createSyncService } from '../../lib/recordings/syncService.js'
import { createPlaudAdapter } from '../../lib/recordings/plaudAdapter.js'
import { createSangomaAdapter } from '../../lib/recordings/sangomaAdapter.js'
import { SYNTHETIC_DIRECTORY, SYNTHETIC_CONTACTS } from '../../lib/recordings/fixtures.js'

function authorized(req, env = process.env) {
  const secret = String(env.CRON_SECRET || '').trim()
  if (!secret) return false
  const header = String(req.headers?.authorization || '').trim()
  return header === `Bearer ${secret}`
}

export default async function handler(req, res) {
  if (!authorized(req)) return res.status(401).json({ ok: false, error: 'Unauthorized sync.' })
  try {
    const service = createSyncService({
      store: createRecordingStore(),
      adapters: [
        { provider: 'plaud', adapter: createPlaudAdapter() },
        { provider: 'sangoma', adapter: createSangomaAdapter() },
      ],
      directory: SYNTHETIC_DIRECTORY,
      contacts: SYNTHETIC_CONTACTS,
    })
    const result = await service.runSync({ after: req.query?.after || null })
    return res.status(200).json(result)
  } catch (error) {
    return res.status(500).json({ ok: false, error: error.message || 'Sync failed.' })
  }
}
