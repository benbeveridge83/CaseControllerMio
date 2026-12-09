import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { transformWithOxc } from 'vite'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
test('AI combined reply prepares a full-context editable suggestion; manual combined reply stays blank and failed sends never submit', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://mio.test' })
  for (const key of ['window','document','sessionStorage','Event','DOMParser','HTMLElement']) globalThis[key] = dom.window[key]
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const { createRoot } = await import('react-dom/client')
  let aiCalls = 0, submitted = 0, failed = false, saved
  globalThis.__suggestMoveClient = {
    reply: async (action, body) => {
      if (action === 'prepare') return { state: 'draft', canSend: true, to: ['client@example.test'], cc: [], bcc: [], subject: 'RE: Order', attachments: [] }
      if (action === 'save') { saved = body; return { state: 'draft' } }
      if (action === 'send') { if (failed) throw new Error('Send rejected'); return { state: 'accepted' } }
      if (action === 'status') return { state: 'draft', canSend: true }
      throw new Error(action)
    },
    message: async () => ({ message: { body: 'FULL ORIGINAL EMAIL', bodyPreview: 'Short preview' } }),
    draft: async message => { aiCalls++; assert.equal(message.body, 'FULL ORIGINAL EMAIL'); return { body: 'Suggested response for your review.' } },
  }
  const file = new URL('../src/email/.suggest-move-render-test.mjs', import.meta.url)
  const source = (await fs.readFile(new URL('../src/email/ReplyComposer.jsx', import.meta.url), 'utf8')).replace("import { emailClient } from './emailClient.js'", 'const emailClient = globalThis.__suggestMoveClient')
  await fs.writeFile(file, (await transformWithOxc(source, 'ReplyComposer.jsx', { jsx: { runtime: 'automatic' } })).code)
  try {
    const { default: Composer } = await import(file.href)
    for (const mode of ['ai','manual','failed-send']) {
      const root = createRoot(document.getElementById('root'))
      sessionStorage.clear(); aiCalls = 0; submitted = 0; failed = mode === 'failed-send'
      try {
        await act(async () => root.render(React.createElement(React.StrictMode, null, React.createElement(Composer, { suggestReply: mode === 'ai', moveAfterSend: true, userId: 'owner', message: { id: mode, accountEmail: 'service@beveridgelawfirm.com', matches: [{ matterName: 'Client Divorce' }] }, replyAll: false, initialText: '', onSubmitted: () => submitted++, onClose: () => {} }))))
        const editor = document.querySelector('[aria-label="Reply message"]')
        assert.equal(aiCalls, mode === 'ai' ? 1 : 0, 'Suggestion runs once even under StrictMode')
        if (mode === 'ai') assert.match(editor.textContent, /Suggested response/)
        else assert.equal(editor.textContent.trim(), '')
        assert.equal(submitted, 0, 'Drafting never triggers post-send movement')
        await act(async () => { editor.innerHTML = '<p>My edited reply.</p>'; editor.dispatchEvent(new Event('input', { bubbles: true })) })
        const send = [...document.querySelectorAll('button')].find(button => button.textContent === 'Send and move original to Read')
        await act(async () => send.click())
        assert.match(saved.html, /My edited reply/)
        assert.equal(submitted, failed ? 0 : 1)
      } finally { await act(async () => root.unmount()) }
    }
  } finally { await fs.unlink(file); dom.window.close() }
})
