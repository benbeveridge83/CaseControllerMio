// Scheduled recordings sync (Vercel cron).
//
// Runs the incremental provider sync with duplicate prevention via the service
// role — there is no user session on a cron request. Invocation is gated by the
// shared Vercel `CRON_SECRET` (sent in the Authorization header) so the endpoint
// cannot be triggered by anonymous callers.
//
// In strict mode (production, or RECORDINGS_STRICT=1) any provider still in mock
// mode is a silent synthetic import, so the sync is blocked with an error instead.
// Real providers that are disconnected also abort (see syncService).

import { createRecordingStore } from '../../lib/recordings/store.js'
import { createSyncService } from '../../lib/recordings/syncService.js'
import { SYNTHETIC_DIRECTORY, SYNTHETIC_CONTACTS } from '../../lib/recordings/fixtures.js'
import { resolveProviders, activeAdapters, isStrictMode, PROVIDER_MODES } from '../../lib/recordings/providerMode.js'

function authorized(req, env = process.env) {
  const secret = String(env.CRON_SECRET || '').trim()
  if (!secret) return false
  const header = String(req.headers?.authorization || '').trim()
  return header === `Bearer ${secret}`
}

export default async function handler(req, res) {
  if (!authorized(req)) return res.status(401).json({ ok: false, error: 'Unauthorized sync.' })
  try {
    const providers = resolveProviders()
    const adapters = activeAdapters(providers)

    if (isStrictMode()) {
      const mockish = providers.filter((p) => p.mode === PROVIDER_MODES.MOCK)
      if (mockish.length) {
        return res.status(503).json({
          ok: false,
          error: 'Sync blocked in strict mode: provider(s) would run in mock mode — ' + mockish.map((p) => p.provider).join(', ') + '. Configure a real connection or disable the sync.',
        })
      }
      if (adapters.length === 0) {
        return res.status(200).json({ ok: true, note: 'No live providers configured; nothing to synchronize.', summary: [] })
      }
    }

    const service = createSyncService({ store: createRecordingStore(), adapters, directory: SYNTHETIC_DIRECTORY, contacts: SYNTHETIC_CONTACTS })
    const result = await service.runSync({ after: req.query?.after || null })
    return res.status(200).json(result)
  } catch (error) {
    return res.status(error.statusCode || 500).json({ ok: false, error: error.message || 'Sync failed.' })
  }
}

