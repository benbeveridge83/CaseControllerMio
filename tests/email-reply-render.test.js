import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { transformWithOxc } from 'vite'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'

test('composer edits recipients, attaches files and saves without sending until explicit Send', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://mio.test/#email' })
  for (const key of ['window','document','sessionStorage','Event','DOMParser','HTMLElement','File','Blob']) globalThis[key] = dom.window[key]
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const calls = [], attachments = [], source = 'service@beveridgelawfirm.com'
  let saved, sent = false, submitted = false, closed = false
  const emailClient = { reply: async (action, body) => {
    calls.push({ action, body })
    if (action === 'prepare') return { draftKey: body.draftKey, accountEmail: source, state: 'draft', canSend: true, to: ['client@example.test'], cc: ['cc@example.test'], bcc: [], subject: 'RE: Matter', quoteHtml: '<p>Original</p>', attachments: [] }
    if (action === 'save') { saved = body; return { state: 'draft' } }
    if (action === 'send') { sent = true; return { state: 'accepted' } }
    if (action === 'attachment') { attachments.push({ id: 'file1', name: body.name, size: body.size }); return { attachments } }
    throw new Error('Unexpected test action: ' + action)
  } }
  globalThis.__replyTestClient = emailClient
  const modulePath = new URL('../src/email/.email-reply-render-test.mjs', import.meta.url)
  const sourceCode = await fs.readFile(new URL('../src/email/ReplyComposer.jsx', import.meta.url), 'utf8')
  await fs.writeFile(modulePath, (await transformWithOxc(sourceCode.replace("import { emailClient } from './emailClient.js'", 'const emailClient = globalThis.__replyTestClient'), 'ReplyComposer.jsx', { jsx: { runtime: 'automatic' } })).code)
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(document.getElementById('root'))
  try {
    const { default: Composer } = await import(modulePath.href)
    await act(async () => root.render(React.createElement(React.StrictMode, null, React.createElement(Composer, { userId: 'owner', message: { id: 'message1', accountEmail: source }, replyAll: true, initialText: 'Proposed response.', onSubmitted: () => { submitted = true }, onClose: () => { closed = true } }))))
    assert.equal(calls.filter(c => c.action === 'prepare').length, 1, 'StrictMode does not create duplicate provider drafts')
    assert.match(document.querySelector('[role=dialog]').textContent, /From: service@/)
    const button = label => [...document.querySelectorAll('button')].find(b => b.textContent === label)
    const input = document.querySelector('[aria-label="Cc"]')
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set
    await act(async () => { setter.call(input, 'other@example.test'); input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })) })
    await act(async () => button('Save draft').click())
    assert.ok(saved)
    assert.equal(saved.cc, 'other@example.test')
    assert.equal(sent, false)
    assert.match(saved.html, /Proposed response/)
    assert.equal(calls[0].body.replyAll, true)
    assert.equal(calls[0].body.accountEmail, source)
    const file = { name: 'order.pdf', type: 'application/pdf', size: 3, arrayBuffer: async () => new Uint8Array([97,98,99]).buffer }
    const fileInput = document.querySelector('input[type=file]')
    Object.defineProperty(fileInput, 'files', { configurable: true, value: [file] })
    await act(async () => fileInput.dispatchEvent(new Event('change', { bubbles: true })))
    assert.match(document.querySelector('[role=dialog]').textContent, /order.pdf/)
    assert.equal(calls.find(c => c.action === 'attachment').body.contentBytes, 'YWJj')
    assert.equal(sent, false)
    await act(async () => button('Send').click())
    assert.equal(sent, true); assert.equal(submitted, true); assert.equal(closed, false)
    assert.equal(calls.filter(c => c.action === 'send').length, 1)
    assert.equal(calls.find(c => c.action === 'send').body.confirmed, true)
  } finally { await act(async () => root.unmount()); await fs.unlink(modulePath).catch(() => {}); dom.window.close() }
})
