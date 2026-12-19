// Computer Use route (served by /api/paralegal.js?action=computer_use). Runs the
// Claude computer-use loop against a remote Sandbox browser (or local Playwright).
// The synthetic demo uses page.setContent() with the self-contained HTML so the
// Sandbox needs NO outbound network (networkPolicy 'deny-all'). The domain
// allowlist is server-controlled and cannot be expanded by the caller. Client
// disconnect cancels the loop and terminates the Sandbox.
import { requireParalegalUser } from '../paralegal/auth.js'
import { runComputerUseLoop } from './computerUseLoop.js'
import { createPlaywrightBrowser } from './browserDriver.js'
import { createSandboxBrowser } from './sandboxDriver.js'
import { SYNTHETIC_COURT_HTML } from './syntheticCourtHtml.js'

function serverAllowlist() {
  // Empty => deny-all (the synthetic demo injects HTML via setContent, no network).
  return String(process.env.SANDBOX_ALLOWED_DOMAINS || '').split(',').map((s) => s.trim()).filter(Boolean)
}

export async function computerUseRoute(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  try {
    await requireParalegalUser(req)
    if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed.' })
    const body = req.body || {}
    const task = String(body.task || '').trim()
    if (!task) return res.status(400).json({ ok: false, error: 'A task is required.' })

    const allowlist = serverAllowlist()
    const useSandbox = process.env.SANDBOX_ENABLED === 'true'
    const driver = useSandbox
      ? await createSandboxBrowser({ allowedDomains: allowlist, timeoutMs: Number(process.env.SANDBOX_TIMEOUT_MS) || 300000, budgetMs: Number(process.env.SANDBOX_BUDGET_MS) || 300000 })
      : await createPlaywrightBrowser({ domainAllowlist: allowlist, executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || null })

    // Client-disconnect cancellation: abort the loop and terminate the sandbox.
    const ac = new AbortController()
    const onClose = () => { ac.abort(); driver.close().catch(() => {}) }
    req.on('close', onClose)

    try {
      if (body.url) await driver.navigate(body.url)
      else await driver.setContent(SYNTHETIC_COURT_HTML)
      const result = await runComputerUseLoop({ task, driver, config: { env: process.env, model: body.model || '' }, maxSteps: Number(body.maxSteps) || 20, signal: ac.signal })
      return res.status(200).json({ ok: true, ...result })
    } finally {
      req.off('close', onClose)
      await driver.close().catch(() => {})
    }
  } catch (error) {
    return res.status(error.statusCode || 500).json({ ok: false, error: error.message || 'Computer Use failed.' })
  }
}


