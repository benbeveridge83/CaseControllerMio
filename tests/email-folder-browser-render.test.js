import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { transformWithOxc } from 'vite'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

test('folder browser opens Inbox directly, loads subfolders and more mail, and ignores an old mailbox response', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://mio.test' })
  for (const key of ['window','document','Event','HTMLElement']) globalThis[key] = dom.window[key]
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const ben = 'ben@beveridgelawfirm.com', office = 'office@beveridgelawfirm.com'
  const calls = [], requests = [], counts = []
  let late
  globalThis.__folderBrowserClient = {
    browseFolders: async (account, parent) => ({ folders: parent ? [{ id: 'child', name: 'Read', totalItemCount: 20 }] : [{ id: 'inbox', name: 'Inbox', childFolderCount: 1 }] }),
    browseMessages: async (account, folder, page = '') => {
      requests.push([account, folder, page])
      if (folder === 'child') return new Promise(resolve => { late = resolve })
      return { messages: account === office ? [] : [{ id: page ? 'second' : account, subject: page ? 'Earlier email' : account }], folder: { totalItemCount: account === ben ? 114 : 0, childFolderCount: account === office ? 6 : 14 }, nextPage: !page && account === ben ? 'next-page' : '' }
    },
  }
  const path = new URL('../src/email/.folder-browser-render-test.mjs', import.meta.url)
  const source = (await fs.readFile(new URL('../src/email/FolderBrowser.jsx', import.meta.url), 'utf8')).replace("import { emailClient } from './emailClient.js'", 'const emailClient = globalThis.__folderBrowserClient')
  await fs.writeFile(path, (await transformWithOxc(source, 'FolderBrowser.jsx', { jsx: { runtime: 'automatic' } })).code)
  const root = createRoot(document.getElementById('root'))
  try {
    const { default: Browser } = await import(path.href)
    function Harness() {
      const [messages, setMessages] = React.useState([])
      return React.createElement(Browser, { accounts: [ben, office], messages, onMessages: setMessages, onCountChange: count => counts.push(count), onContextChange: () => calls.push('context'), renderRow: m => React.createElement('p', { key: m.id, className: 'test-email' }, m.subject) })
    }
    const button = label => [...document.querySelectorAll('button')].find(b => b.textContent === label)
    await act(async () => root.render(React.createElement(Harness)))
    assert.deepEqual(requests[0], [ben, 'inbox', ''])
    assert.match(document.querySelector('.test-email').textContent, /ben@/)
    assert.match(document.querySelector('.mio-email-folder-content header').textContent, /1 loaded of 114/)
    assert.equal(counts.at(-1), 114)
    await act(async () => button('Load more emails').click())
    assert.equal(document.querySelectorAll('.test-email').length, 2)
    await act(async () => document.querySelector('[aria-label="Expand Inbox"]').click())
    await act(async () => button('Read20').click())
    const mailbox = document.querySelector('[aria-label="Browse mailbox"]')
    await act(async () => { mailbox.value = office; mailbox.dispatchEvent(new Event('change', { bubbles: true })) })
    assert.deepEqual(requests.at(-1), [office, 'inbox', ''])
    await act(async () => late({ messages: [{ id: 'late', subject: 'Wrong old mailbox' }] }))
    assert.equal(document.querySelectorAll('.test-email').length, 0)
    assert.equal(counts.at(-1), 0)
    assert.match(document.querySelector('.mio-email-folder-content').textContent, /No emails directly in this folder.*6 subfolders/)
    assert.ok(!document.body.textContent.includes('Wrong old mailbox'))
    assert.ok(calls.length >= 3)
  } finally { await act(async () => root.unmount()); await fs.unlink(path); delete globalThis.__folderBrowserClient; dom.window.close() }
})
