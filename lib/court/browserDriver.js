// Playwright-based browser driver for Computer Use. Uses playwright-core (already
// a dependency); a Chromium executable must be available (Vercel Sandbox provides
// one, or run `npx playwright install chromium` locally). The browser is launched
// lazily so importing this module never requires a browser binary.

export async function createPlaywrightBrowser({ executablePath = null, headless = true, domainAllowlist = [] } = {}) {
  const { chromium } = await import('playwright-core')
  const browser = await chromium.launch({ headless, executablePath: executablePath || undefined })
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } })

  async function assertAllowed(url) {
    if (domainAllowlist.length) {
      const host = new URL(url).hostname
      if (!domainAllowlist.some((allowed) => host === allowed || host.endsWith('.' + allowed))) {
        throw new Error(`Navigation to ${host} is not allowed by the domain allowlist.`)
      }
    }
  }

  return {
    async navigate(url) {
      await assertAllowed(url)
      await page.goto(url, { waitUntil: 'domcontentloaded' })
    },
    async setContent(html) {
      await page.setContent(String(html || ''), { waitUntil: 'domcontentloaded' })
    },
    async screenshot() {
      return (await page.screenshot({ type: 'png' })).toString('base64')
    },
    async click(x, y) { await page.mouse.click(x, y) },
    async type(text) { await page.keyboard.type(String(text || '')) },
    async keypress(keys) { for (const k of keys) await page.keyboard.press(k) },
    async scroll(amount, direction) { await page.mouse.wheel(0, direction === 'up' ? -amount : amount) },
    async doubleClick(x, y) { await page.mouse.dblclick(x, y) },
    async moveMouse(x, y) { await page.mouse.move(x, y) },
    async wait(seconds) { await page.waitForTimeout((Number(seconds) || 1) * 1000) },
    async download() { const dl = await page.waitForEvent('download', { timeout: 30000 }); return await dl.path() },
    async content() { return page.content() },
    async close() { await browser.close() },
  }
}
