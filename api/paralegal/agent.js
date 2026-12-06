// Model-driven Paralegal agent route: runs the unified tool-calling loop with the
// full Need to Set / email / calendar / court tool set. Approval-gated actions
// (email send, party writes) remain gated at the tool level.
import { requireParalegalUser } from '../../lib/paralegal/auth.js'
import { defaultToolRegistry } from '../../lib/paralegal/registry.js'
import { runAgentLoop } from '../../lib/paralegal/agent.js'
import { buildAgentContext } from '../../lib/paralegal/context.js'

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed.' })
  try {
    const user = await requireParalegalUser(req)
    const body = req.body || {}
    const ctx = buildAgentContext({ user, req, body })
    const result = await runAgentLoop({
      message: body.message,
      history: body.history,
      snapshot: body.snapshot,
      registry: defaultToolRegistry,
      ctx,
      config: { env: process.env, model: body.model || '' },
    })
    return res.status(200).json({ ok: true, mode: 'agent', ...result })
  } catch (error) {
    const status = error.statusCode || (error.code === 'INVALID_MESSAGE' ? 400 : (error.code === 'PROVIDER_NOT_CONFIGURED' || error.code === 'PROVIDER_CONFIDENTIALITY_REJECTED') ? 503 : 500)
    return res.status(status).json({ ok: false, error: error.message || 'Paralegal agent failed.' })
  }
}
