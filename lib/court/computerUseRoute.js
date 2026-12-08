// Computer Use route (served by /api/paralegal.js?action=computer_use). Runs the
// Claude computer-use loop against a Playwright browser with a domain allowlist.
// Requires a Chromium binary: Vercel Sandbox (recommended) or a local install.
import { requireParalegalUser } from '../paralegal/auth.js'
import { runComputerUseLoop } from './computerUseLoop.js'
import { createPlaywrightBrowser } from './browserDriver.js'

export async function computerUseRoute(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  try {
    await requireParalegalUser(req)
    if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed.' })
    const body = req.body || {}
    const task = String(body.task || '').trim()
    if (!task) return res.status(400).json({ ok: false, error: 'A task is required.' })

    const allowlist = Array.isArray(body.domains) && body.domains.length ? body.domains : ['localhost', '127.0.0.1', 'vercel.app', 'example.com']
    const driver = await createPlaywrightBrowser({ domainAllowlist: allowlist, executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || null })
    try {
      if (body.url) await driver.navigate(body.url)
      const result = await runComputerUseLoop({
        task,
        driver,
        config: { env: process.env, model: body.model || '' },
        maxSteps: Number(body.maxSteps) || 20,
        onStep: body.stream ? (step) => { /* optional streaming hook */ } : undefined,
      })
      return res.status(200).json({ ok: true, ...result })
    } finally {
      await driver.close().catch(() => {})
    }
  } catch (error) {
    return res.status(error.statusCode || 500).json({ ok: false, error: error.message || 'Computer Use failed.' })
  }
}
