// Sandbox connection test: provisions a sandbox, installs/launches Chromium,
// connects over CDP, takes a screenshot to confirm the browser is alive, and then
// cleans up. Reports each step so failures are attributed precisely.
import { requireParalegalUser } from '../paralegal/auth.js'
import { createSandboxBrowser } from './sandboxDriver.js'

export async function sandboxTestRoute(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  try {
    await requireParalegalUser(req)
    if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed.' })
    const allowed = String(process.env.SANDBOX_ALLOWED_DOMAINS || 'vercel.app').split(',').map((s) => s.trim()).filter(Boolean)
    const steps = []
    let driver
    try {
      steps.push('provisioning sandbox + installing chromium...')
      driver = await createSandboxBrowser({ allowedDomains: allowed, budgetMs: Number(process.env.SANDBOX_BUDGET_MS) || 300000 })
      steps.push('chromium launched; connecting over CDP...')
      const shot = await driver.screenshot()
      steps.push(`browser connected (screenshot ${shot ? shot.length : 0} bytes)`)
      return res.status(200).json({ ok: true, steps, allowedDomains: allowed })
    } catch (error) {
      return res.status(502).json({ ok: false, error: error.message || 'Sandbox test failed.', steps, allowedDomains: allowed })
    } finally {
      if (driver) await driver.close().catch(() => {})
    }
  } catch (error) {
    return res.status(error.statusCode || 500).json({ ok: false, error: error.message || 'Sandbox test failed.' })
  }
}
