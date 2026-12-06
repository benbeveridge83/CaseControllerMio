// Live connection test for the AI provider. Staff-only. Makes one minimal call
// (max_tokens: 8) to the configured gateway and reports latency + model without
// echoing any response content. Used to verify the Claude AI Gateway connection.
import { requireParalegalUser } from '../../lib/paralegal/auth.js'
import { resolveConfig, assertConfidentiality, buildAnthropicRequest } from '../../lib/paralegal/providers.js'

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  try {
    await requireParalegalUser(req)
    if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed.' })
    const cfg = assertConfidentiality(resolveConfig({ env: process.env }))
    if (!cfg.gatewayKey && !cfg.directKey) return res.status(503).json({ ok: false, error: 'The AI provider is not configured for this environment.' })
    const { url, headers, body } = buildAnthropicRequest({
      config: cfg,
      system: 'Ping',
      messages: [{ role: 'user', content: 'Reply with the single word: ok' }],
      maxTokens: 8,
    })
    const started = Date.now()
    const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(cfg.timeoutMs) })
    const latencyMs = Date.now() - started
    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
      return res.status(502).json({ ok: false, error: data?.error?.message || `Provider returned ${response.status || 'unknown'}.`, latencyMs })
    }
    return res.status(200).json({ ok: true, latencyMs, model: cfg.gatewayModel, provider: cfg.provider, confidentialityApproved: cfg.zeroRetention ? true : 'not-required' })
  } catch (error) {
    return res.status(error.statusCode || 500).json({ ok: false, error: error.message || 'Connection test failed.' })
  }
}
