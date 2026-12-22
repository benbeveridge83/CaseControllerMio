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

test('a collapsed panel never speaks a late answer, resubmits or retains voice consent', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://mio.test', pretendToBeVisual: true })
  for (const key of ['window', 'document', 'localStorage', 'Event', 'HTMLElement']) globalThis[key] = dom.window[key]
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const requests = []
  let mic, resolve, spoken = 0
  window.mockAsk = args => { requests.push(args); return new Promise(r => { resolve = r }) }
  window.SpeechRecognition = class {
    processLocally = false
    start() { mic = this }
    stop() { this.onend() }
    abort() {}
  }
  window.SpeechSynthesisUtterance = class {}
  window.speechSynthesis = { getVoices: () => [{ lang: 'en-US', localService: true }], speak: () => { spoken++ }, cancel() {} }
  const src = await fs.readFile(new URL('../src/paralegal/ParalegalFloatingPanel.jsx', import.meta.url), 'utf8')
  const stub = src.replace("import { paralegalAgent } from './agent-client.js'", 'const paralegalAgent = { ask: window.mockAsk }')
  const compiled = await transformWithOxc(stub, 'ParalegalFloatingPanel.jsx', { jsx: { runtime: 'automatic' } })
  const file = new URL('../src/paralegal/.floating-voice-test.mjs', import.meta.url)
  await fs.writeFile(file, compiled.code)
  const root = createRoot(document.getElementById('root'))
  const click = selector => act(async () => document.querySelector(selector).click())
  try {
    const { default: Panel } = await import(file.href)
    await act(async () => root.render(React.createElement(Panel, { getSnapshot: () => [] })))
    await click('button')
    await click('input[type=checkbox]')
    await click('[title="Speak your request"]')
    await act(async () => mic.onresult({ results: [[{ transcript: 'Sample question' }]] }))
    assert.equal(requests.length, 1)
    assert.equal(requests[0].voice, true)
    await click('[aria-label="Collapse"]')
    assert.ok(requests[0].signal.aborted)
    await click('button')
    await act(async () => resolve({ text: 'Late answer' }))
    assert.equal(spoken, 0)
    assert.equal(document.querySelector('input[type=checkbox]').checked, false)
    assert.doesNotMatch(document.body.textContent, /Late answer/)
    assert.doesNotMatch(JSON.stringify(localStorage), /Sample question|Late answer/)
  } finally {
    await act(async () => root.unmount())
    dom.window.close()
    await fs.unlink(file)
  }
})
