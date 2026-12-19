// Gateway health diagnostic: reports the resolved model/provider/route and ZDR
// enforcement state without exposing any credential. Verifies actual provider
// routing under the AI Gateway ZDR restrictions.
import { requireParalegalUser } from './auth.js'
import { resolveConfig, assertConfidentiality, describeConfig } from './providers.js'

export async function gatewayHealthRoute(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  try {
    await requireParalegalUser(req)
    if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Method not allowed.' })
    assertConfidentiality(resolveConfig({ env: process.env }))
    const d = describeConfig({ env: process.env })
    return res.status(200).json({
      ok: true,
      model: d.model,
      provider: d.provider,
      vendor: d.vendor,
      authMode: d.authMode,
      gatewayConfigured: d.gatewayConfigured,
      zeroDataRetention: d.zeroDataRetention,
      confidentialityApproved: d.confidentialityApproved,
      dataMode: d.dataMode,
      limits: { maxTokens: d.maxTokens, maxSteps: d.maxSteps, maxRequests: d.maxRequests, timeoutMs: d.timeoutMs },
    })
  } catch (error) {
    return res.status(error.statusCode || 500).json({ ok: false, error: error.message || 'Gateway health check failed.' })
  }
}
