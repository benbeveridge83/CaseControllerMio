// Vercel Sandbox-backed browser driver. Provisions an isolated Linux microVM via
// @vercel/sandbox, installs Chromium, and drives it with Playwright. The browser
// runs INSIDE the sandbox (not the ordinary Function). The domain allowlist and
// private-network / metadata / redirect / subresource blocking are enforced
// server-side and cannot be expanded by the model or caller.

const BLOCKED_INTERNAL_SUFFIXES = ['.internal', '.localhost', '.local']
const BLOCKED_IP = /^(10\.|127\.|169\.254\.|172\.(1[6-9]|2[0-9]|3[01])\.|192\.168\.|0\.0\.0\.0|::1|fe80:|fc|fd)/
const BLOCKED_METADATA_HOSTS = new Set(['metadata.google.internal', '169.254.169.254', 'instance-data'])

export function assertAllowedUrl(url, allowedDomains = []) {
  let parsed
  try { parsed = new URL(url) } catch { throw Object.assign(new Error('Invalid URL.'), { code: 'SANDBOX_INVALID_URL' }) }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw Object.assign(new Error('Only http/https are allowed.'), { code: 'SANDBOX_BAD_PROTOCOL' })
  const host = parsed.hostname
  if (BLOCKED_METADATA_HOSTS.has(host)) throw Object.assign(new Error('Cloud metadata endpoints are blocked.'), { code: 'SANDBOX_METADATA_BLOCKED' })
  if (BLOCKED_IP.test(host)) throw Object.assign(new Error('Private or internal network addresses are blocked.'), { code: 'SANDBOX_PRIVATE_NETWORK' })
  if (BLOCKED_INTERNAL_SUFFIXES.some((s) => host.endsWith(s))) throw Object.assign(new Error('Internal hosts are blocked.'), { code: 'SANDBOX_INTERNAL_HOST' })
  if (allowedDomains.length && !allowedDomains.some((d) => host === d || host.endsWith('.' + d))) {
    throw Object.assign(new Error(`Domain ${host} is not in the allowed list.`), { code: 'SANDBOX_DOMAIN_DENIED' })
  }
  return true
}

export async function createSandboxBrowser({ allowedDomains = [], timeoutMs = 300000, budgetMs = 300000, sandboxSdk = null } = {}) {
  const { Sandbox } = sandboxSdk || await import('@vercel/sandbox')
  const startedAt = Date.now()
  // Narrow egress: allow only the permitted domains, else deny all outbound.
  const networkPolicy = allowedDomains.length ? { allow: allowedDomains } : 'deny-all'
  // v3 SDK: persistent:false (no snapshot = automatic cleanup), timeoutMs caps the session.
  const sandbox = await Sandbox.create({ persistent: false, timeoutMs: Math.min(timeoutMs, 30 * 60 * 1000), networkPolicy })
  await sandbox.updateNetworkPolicy(networkPolicy)
  let stopped = false

  async function budgetCheck() {
    if (Date.now() - startedAt > budgetMs) throw Object.assign(new Error('Sandbox spending limit exceeded.'), { code: 'SANDBOX_BUDGET_EXCEEDED' })
  }

  // Install Chromium + Playwright inside the sandbox. v3: runCommand(command, args).
  const install = await sandbox.runCommand('bash', ['-c', 'npm init -y >/dev/null 2>&1 && npm install playwright-core >/dev/null 2>&1 && npx playwright-core install chromium'])
  if (install.exitCode !== 0) throw Object.assign(new Error(`Chromium install failed: ${await install.stderr()}`), { code: 'SANDBOX_CHROMIUM_INSTALL_FAILED' })

  const port = 9222
  // Launch Chromium with remote debugging in the background (detached). The sandbox
  // exposes the port via its public domain; sandbox.domain(port) resolves it.
  await sandbox.runCommand({ cmd: 'bash', args: ['-c', `node -e "const{chromium}=require('playwright-core');chromium.launch({args:['--remote-debugging-port=${port}','--no-sandbox']})"`], detached: true })

  const { chromium } = await import('playwright-core')
  // Resolve browser connectivity automatically. domain() returns a full URL.
  const cdpUrl = process.env.SANDBOX_CDP_URL || sandbox.domain(port)
  const browser = await chromium.connectOverCDP(cdpUrl)
  const context = browser.contexts()[0] || await browser.newContext({ viewport: { width: 1024, height: 768 } })
  const page = context.pages()[0] || await context.newPage()

  // Block unauthorized subresource/redirect requests at the network layer.
  await context.route('**/*', (route) => {
    try { assertAllowedUrl(route.request().url(), allowedDomains); return route.continue() }
    catch { return route.abort() }
  })

  return {
    async navigate(url) { await budgetCheck(); assertAllowedUrl(url, allowedDomains); await page.goto(url, { waitUntil: 'domcontentloaded' }) },
    async setContent(html) { await budgetCheck(); await page.setContent(String(html || ''), { waitUntil: 'domcontentloaded' }) },
    async screenshot() { await budgetCheck(); return (await page.screenshot({ type: 'png' })).toString('base64') },
    async click(x, y) { await page.mouse.click(x, y) },
    async type(text) { await page.keyboard.type(String(text || '')) },
    async keypress(keys) { for (const k of keys) await page.keyboard.press(k) },
    async scroll(amount, direction) { await page.mouse.wheel(0, direction === 'up' ? -amount : amount) },
    async doubleClick(x, y) { await page.mouse.dblclick(x, y) },
    async moveMouse(x, y) { await page.mouse.move(x, y) },
    async wait(seconds) { await page.waitForTimeout((Number(seconds) || 1) * 1000) },
    async download() { const dl = await page.waitForEvent('download', { timeout: 30000 }); return await dl.path() },
    async stop() { if (stopped) return; stopped = true; await browser.close().catch(() => {}); await sandbox.stop().catch(() => {}) },
    async close() { await this.stop() },
  }
}
