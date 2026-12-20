// Browser-based acceptance test for the Paralegal. Drives a headless Chromium
// against the local full-stack server (scripts/local-e2e-server.mjs), which
// serves the static build and routes /api/* to the real handlers using the
// gitignored .env.testing credentials.
import { chromium } from 'playwright-core'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { startServer } from './local-e2e-server.mjs'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const envFile = path.join(root, '.env.testing')
const env = {}
for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m) env[m[1]] = m[2].trim()
}
const password = readFileSync(path.join(root, 'paralegal-testing-install', 'TESTING_PASSWORD.txt'), 'utf8').trim()

const baseURL = process.env.E2E_BASE_URL || 'http://localhost:4173'
const results = []
function report(name, ok, detail = '') { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`) }

// Start the local full-stack server in-process (static build + /api routing).
await startServer()
await new Promise((r) => setTimeout(r, 500))

const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
const apiErrors = []
page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 400) apiErrors.push(`${r.status()} ${r.url()}`) })

try {
  await page.goto(baseURL, { waitUntil: 'domcontentloaded', timeout: 30000 })
  await page.waitForSelector('input[placeholder="Email"]', { timeout: 15000 })
  report('app renders the login page', true)

  await page.fill('input[placeholder="Email"]', 'paralegal.test@beveridgelawfirm.com')
  await page.fill('input[placeholder="Password"]', password)
  await page.click('button[type="submit"]')
  await page.waitForFunction(() => !document.querySelector('input[placeholder="Email"]'), { timeout: 20000 })
  report('login succeeds (login form dismissed)', true)

  // Give the session/access check a moment, then open the Paralegal page.
  await page.waitForTimeout(2500)
  await page.goto(baseURL + '/#paralegal', { waitUntil: 'domcontentloaded', timeout: 30000 })
  await page.waitForTimeout(3500)
  const body = await page.textContent('body')
  report('app reaches main UI after login', /Log Out|Add New User|Paralegal/i.test(body || ''))
  report('no paralegal API 4xx/5xx during load', apiErrors.length === 0, apiErrors.slice(0, 3).join(' | '))
} catch (error) {
  report('browser test completed without throwing', false, error.message)
} finally {
  await browser.close()
}

const failed = results.filter((r) => !r.ok)
console.log(`\n=== ${results.length - failed.length}/${results.length} browser checks passed ===`)
if (failed.length) { console.log('Failures:'); for (const f of failed) console.log('  - ' + f.name + (f.detail ? ': ' + f.detail : '')) }
process.exit(failed.length ? 1 : 0)
