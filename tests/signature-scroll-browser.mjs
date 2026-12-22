import assert from 'node:assert/strict'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { chromium } from 'playwright-core'
const server = await createServer({ configFile: false, plugins: [react()], server: { host: '127.0.0.1', port: 0 } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox'] })
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(server.resolvedUrls.local[0] + 'tests/fixtures/signature-scroll/')
  await page.waitForFunction(() => document.querySelector('#ready').textContent === 'true', { timeout: 30000 })
  assert.equal(await page.locator('#subject').textContent(), 'Please e-sign')
  assert.equal(await page.locator('.mio-sign-scroll-page').count(), 400)
  assert.ok(await page.locator('.mio-sign-scroll canvas').count() < 12)
  const viewport = page.getByRole('region', { name: 'Scrollable PDF pages' })
  assert.ok(await viewport.evaluate(el => el.scrollHeight > el.clientHeight))
  await viewport.evaluate(el => { el.scrollTop = el.children[18].offsetTop })
  await page.getByText('Page 19 of 400', { exact: true }).waitFor()
  const jump = page.getByRole('textbox', { name: 'Go to page' })
  await jump.fill('400')
  await page.getByRole('button', { name: 'Go', exact: true }).click()
  await page.getByText('Page 400 of 400', { exact: true }).waitFor()
  const last = page.locator('[data-page="400"] .mio-sign-sheet.is-editing')
  await last.waitFor()
  await last.click({ position: { x: 200, y: 200 } })
  let fields = JSON.parse(await page.locator('#fields').textContent())
  assert.equal(fields[0].page, 399)
  await jump.fill('1')
  await jump.press('Enter')
  await page.getByText('Page 1 of 400', { exact: true }).waitFor()
  await page.locator('[data-page="1"] .mio-sign-sheet.is-editing').waitFor()
  await page.getByRole('button', { name: 'Add signature to page' }).click()
  fields = JSON.parse(await page.locator('#fields').textContent())
  assert.equal(fields[1].page, 0)
  await jump.fill('400')
  await jump.press('Enter')
  await page.locator('[data-page="400"] .mio-sign-box').waitFor()
  assert.ok(await page.locator('.mio-sign-scroll canvas').count() < 12)
  assert.deepEqual(errors, [])
  console.log('400-page scrolling, page jump, lazy rendering, signature field persistence, and subject: PASS')
} finally {
  await browser?.close()
  await server.close()
}
