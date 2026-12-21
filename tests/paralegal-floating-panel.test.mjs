import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { transformWithOxc } from 'vite'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

test('floating Paralegal panel renders collapsed and expands with text + voice input', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://mio.test', pretendToBeVisual: true })
  for (const key of ['window', 'document', 'localStorage', 'Event', 'HTMLElement']) globalThis[key] = dom.window[key]
  globalThis.IS_REACT_ACT_ENVIRONMENT = true

  const source = await fs.readFile(new URL('../src/paralegal/ParalegalFloatingPanel.jsx', import.meta.url), 'utf8')
  // Stub the agent client so the render test does not pull in the Supabase chain.
  const stubbed = source.replace("import { paralegalAgent } from './agent-client.js'", "const paralegalAgent = { ask: async () => ({ text: 'ok' }) }")
  const transformed = await transformWithOxc(stubbed, 'ParalegalFloatingPanel.jsx', { jsx: { runtime: 'automatic' } })
  const componentPath = new URL('../src/paralegal/.paralegal-floating-test.mjs', import.meta.url)
  await fs.writeFile(componentPath, transformed.code)

  const root = createRoot(document.getElementById('root'))
  try {
    const { default: Panel } = await import(componentPath.href)
    await act(async () => root.render(React.createElement(Panel, { getSnapshot: () => [] })))

    const launcher = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('AI Paralegal'))
    assert.ok(launcher, 'collapsed launcher button renders')

    await act(async () => launcher.click())
    assert.ok(document.querySelector('section[aria-label="AI Paralegal"]'), 'expanded panel section renders')
    assert.match(document.querySelector('header').textContent, /every page/)
    assert.ok(document.querySelector('input[placeholder*="Ask or navigate"]'), 'text input renders')
    assert.ok(document.querySelector('button[title="Speak your request"]'), 'voice button renders')

    // Collapse again.
    await act(async () => document.querySelector('button[aria-label="Collapse"]').click())
    assert.equal(document.querySelector('section[aria-label="AI Paralegal"]'), null, 'collapses back to the launcher')
  } finally {
    await fs.unlink(componentPath).catch(() => {})
  }
})
