// Provider status endpoint: returns a secret-free summary of the configured AI
// provider (model, provider, confidentiality, limits) for the settings UI and
// connection diagnostics. No keys are ever returned.
import { requireParalegalUser } from '../../lib/paralegal/auth.js'
import { describeConfig } from '../../lib/paralegal/providers.js'

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  try {
    await requireParalegalUser(req)
    if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Method not allowed.' })
    const status = describeConfig({ env: process.env })
    return res.status(200).json({ ok: true, status })
  } catch (error) {
    return res.status(error.statusCode || 500).json({ ok: false, error: error.message || 'Provider status failed.' })
  }
}
