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

// Narrow install-time egress: npm registry + Playwright Chromium CDN. This is only
// active during provisioning; the runtime policy (deny-all or allowlist) is enforced
// before Claude begins operating.
const INSTALL_NETWORK_POLICY = { allow: ['registry.npmjs.org', '*.npmjs.org', 'cdn.playwright.dev', 'playwright.azureedge.net', 'storage.googleapis.com', '*.googleapis.com', 'archive.ubuntu.com', 'security.ubuntu.com', '*.ubuntu.com'] }

export async function createSandboxBrowser({ allowedDomains = [], timeoutMs = 300000, budgetMs = 300000, sandboxSdk = null, snapshotId = null } = {}) {
  const { Sandbox } = sandboxSdk || await import('@vercel/sandbox')
  const startedAt = Date.now()
  const runtimePolicy = allowedDomains.length ? { allow: allowedDomains } : 'deny-all'
  const sid = snapshotId || process.env.SANDBOX_SNAPSHOT_ID || ''
  // Provision with narrow install traffic; deny-all (or allowlist) enforced after install.
  // With a prebuilt snapshot, Chromium + deps are already present, so we provision with
  // the runtime policy directly and skip the install steps (fast start).
  const sandbox = await Sandbox.create({ persistent: false, timeoutMs: Math.min(timeoutMs, 30 * 60 * 1000), networkPolicy: sid ? runtimePolicy : INSTALL_NETWORK_POLICY, ports: [9222], ...(sid ? { snapshotId: sid } : {}) })
  const root = sandbox.asUser('root')
  let stopped = false

  async function cleanup() { if (stopped) return; stopped = true; await sandbox.stop().catch(() => {}) }
  async function budgetCheck() { if (Date.now() - startedAt > budgetMs) throw Object.assign(new Error('Sandbox spending limit exceeded.'), { code: 'SANDBOX_BUDGET_EXCEEDED' }) }

  async function runInstall(cmd, label, asRoot = false) {
    const r = await (asRoot ? root : sandbox).runCommand('bash', ['-c', cmd])
    if (r.exitCode !== 0) {
      const out = String(await r.stdout().catch(() => '') || '')
      const err = String(await r.stderr().catch(() => '') || '')
      throw Object.assign(new Error(`${label} failed (exit ${r.exitCode}): ${err || out || 'no output'}`), { code: 'SANDBOX_INSTALL_FAILED', detail: { label, exitCode: r.exitCode, stdout: out.slice(0, 600), stderr: err.slice(0, 600) } })
    }
    return r
  }

  try {
    await budgetCheck()
    if (!sid) {
      await runInstall('npm init -y', 'npm init')
      await runInstall('npm install playwright-core http-proxy', 'playwright-core + http-proxy install')
      await runInstall('npx playwright-core install chromium', 'chromium install')
      await runInstall("sed -i 's|http://|https://|g' /etc/apt/sources.list.d/ubuntu.sources && apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends libglib2.0-0t64 libnss3 libnspr4 libatk1.0-0t64 libatk-bridge2.0-0 libcups2t64 libdrm2 libdbus-1-3 libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libasound2t64 libatspi2.0-0t64 libx11-6 libxcb1 libxext6 libx11-xcb1 libpango-1.0-0 libcairo2 fonts-liberation", 'chromium system deps', true)
    }

    // Enforce the runtime policy (deny-all for the synthetic demo) before operating.
    await sandbox.updateNetworkPolicy(runtimePolicy)

    const port = 9222            // exposed port (host-rewriting proxy)
    const chromePort = 9223      // internal Chrome CDP port
    // Launch the Chrome binary directly on the internal port (not via Playwright's
    // launch(), which adds --remote-debugging-pipe and would override the TCP port).
    await sandbox.runCommand({ cmd: 'bash', args: ['-c', `CHROME=$(find ~/.cache/ms-playwright -path '*chrome-linux64/chrome' -type f | head -1); "$CHROME" --headless=new --no-sandbox --disable-gpu --disable-dev-shm-usage --remote-debugging-port=${chromePort} --user-data-dir=/tmp/cdp-profile about:blank >/dev/null 2>/tmp/chromium-err.txt`], detached: true })

    // Chrome's DevTools server rejects the sandbox proxy's public Host header, so run a
    // host-rewriting proxy on the exposed port that forwards to the internal Chrome port
    // and rewrites ws://127.0.0.1:<chrome> to wss://<public-host> in the /json responses.
    await sandbox.writeFiles([{ path: '/vercel/cdp-proxy.js', content: `const http = require('http');
const httpProxy = require('http-proxy');
const CH = '127.0.0.1', CP = ${chromePort};
const proxy = httpProxy.createProxyServer({ target: 'http://' + CH + ':' + CP, changeOrigin: true, ws: true });
const server = http.createServer((req, res) => {
  if (req.url && (req.url === '/json' || req.url.startsWith('/json/'))) {
    const preq = http.request({ host: CH, port: CP, path: req.url, method: 'GET', headers: { host: CH + ':' + CP } }, (pres) => {
      const chunks = [];
      pres.on('data', (c) => chunks.push(c));
      pres.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8').split('ws://' + CH + ':' + CP).join('wss://' + req.headers.host);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(body);
      });
    });
    preq.on('error', () => { res.writeHead(502); res.end('proxy error'); });
    preq.end();
  } else {
    proxy.web(req, res);
  }
});
server.on('upgrade', (req, socket, head) => proxy.ws(req, socket, head));
server.listen(${port}, '0.0.0.0');` }])
    await sandbox.runCommand({ cmd: 'bash', args: ['-c', `node /vercel/cdp-proxy.js >/dev/null 2>/tmp/proxy-err.txt`], detached: true })

    const { chromium } = await import('playwright-core')
    const cdpUrl = process.env.SANDBOX_CDP_URL || sandbox.domain(port)
    let browser
    let lastErr
    for (let attempt = 0; attempt < 8; attempt++) {
      try { browser = await chromium.connectOverCDP(cdpUrl); break }
      catch (e) { lastErr = e; await new Promise((r) => setTimeout(r, 4000)) }
    }
    if (!browser) {
      let diag = ''
      try { const r = await sandbox.runCommand('bash', ['-c', 'cat /tmp/chromium-err.txt /tmp/proxy-err.txt 2>/dev/null']); diag = String(await r.stdout().catch(() => '') || '') } catch {}
      throw Object.assign(new Error(`Chromium start/connect failed: ${lastErr?.message || 'unknown'}${diag ? ' | ' + diag.slice(0, 500) : ''}`), { code: 'SANDBOX_CHROMIUM_START_FAILED' })
    }
    const context = browser.contexts()[0] || await browser.newContext({ viewport: { width: 1024, height: 768 } })
    const page = context.pages()[0] || await context.newPage()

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
  } catch (error) {
    await cleanup()
    throw error
  }
}

