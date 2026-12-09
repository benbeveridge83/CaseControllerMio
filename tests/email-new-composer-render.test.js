import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { transformWithOxc } from 'vite'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
test('new email accepts spoken intent, refines it into editable To/CC/subject/body and never sends on drafting', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://mio.test' })
  for (const key of ['window','document','sessionStorage','Event','DOMParser','HTMLElement']) globalThis[key] = dom.window[key]
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const { createRoot } = await import('react-dom/client')
  let prepared, instructions, saved, sends = 0, starts = 0
  globalThis.__newComposerClient = {
    reply: async (action, body) => {
      if (action === 'prepare') { prepared = body; return { state: 'draft', canSend: true, to: [], cc: [], bcc: [], subject: '', attachments: [] } }
      if (action === 'save') { saved = body; return { state: 'draft' } }
      if (action === 'send') { sends++; return { state: 'accepted' } }
      throw new Error(action)
    },
    composeInstructions: async (text, contacts) => { instructions = text; assert.equal(contacts[0].name, 'Charles'); return { to: ['charles@example.test'], cc: ['elaine@example.test'], bcc: [], subject: 'Proposed order', body: 'Good afternoon, Charles,\n\nPlease send the proposed order for our review.', warnings: [] } },
  }
  window.SpeechRecognition = class {
    start() { starts++; this.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: 'Email Charles and cc Elaine. Ask him for the order.' }], { isFinal: true })] }) }
    stop() { this.onend() }
    abort() {}
  }
  const file = new URL('../src/email/.new-composer-render-test.mjs', import.meta.url)
  const source = (await fs.readFile(new URL('../src/email/ReplyComposer.jsx', import.meta.url), 'utf8')).replace("import { emailClient } from './emailClient.js'", 'const emailClient = globalThis.__newComposerClient')
  await fs.writeFile(file, (await transformWithOxc(source, 'ReplyComposer.jsx', { jsx: { runtime: 'automatic' } })).code)
  const root = createRoot(document.getElementById('root'))
  try {
    const { default: Composer } = await import(file.href)
    await act(async () => root.render(React.createElement(Composer, { composeNew: true, userId: 'owner', message: { id: 'new', accountEmail: 'ben@beveridgelawfirm.com' }, replyAll: false, contacts: [{ name: 'Charles', email: 'charles@example.test' }], onSubmitted: () => {}, onClose: () => {} })))
    const button = label => [...document.querySelectorAll('button')].find(button => button.textContent === label)
    assert.ok(document.querySelector('[aria-label="New email composer"]')); assert.equal(prepared.composeNew, true)
    await act(async () => button('Dictate instructions').click()); assert.equal(starts, 1)
    await act(async () => button('Stop dictation').click())
    await act(async () => button('Draft from instructions').click())
    assert.match(instructions, /Email Charles and cc Elaine/)
    assert.equal(document.querySelector('[aria-label="To"]').value, 'charles@example.test')
    assert.equal(document.querySelector('[aria-label="Cc"]').value, 'elaine@example.test')
    assert.equal(document.querySelector('[aria-label="Subject"]').value, 'Proposed order')
    assert.match(document.querySelector('[aria-label="Reply message"]').textContent, /Please send the proposed order/)
    assert.equal(sends, 0)
    await act(async () => button('Save draft').click()); assert.match(saved.html, /Good afternoon/); assert.equal(sends, 0)
  } finally { await act(async () => root.unmount()); await fs.unlink(file); dom.window.close() }
})
