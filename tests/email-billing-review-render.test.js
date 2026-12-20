import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { transformWithOxc } from 'vite'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { emailBillingProposals } from '../src/email/billingReview.js'
test('billing review supports editable checked batches, independent approval and failed-save retry with stable IDs', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://mio.test' })
  for (const key of ['window','document','Event','HTMLElement']) globalThis[key] = dom.window[key]
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const { createRoot } = await import('react-dom/client')
  const file = new URL('../src/email/.billing-review-render-test.mjs', import.meta.url)
  await fs.writeFile(file, (await transformWithOxc(await fs.readFile(new URL('../src/email/EmailBillingReview.jsx', import.meta.url), 'utf8'), 'EmailBillingReview.jsx', { jsx: { runtime: 'automatic' } })).code)
  const root = createRoot(document.getElementById('root')), saved = []
  let fail = true, rows, closes = 0
  const defaultsFor = () => ({ rate: 300 })
  const initial = emailBillingProposals(['first','second','third'].map(id => ({ id, subject: id, accountEmail: 'ben@beveridgelawfirm.com', matches: [{ matterId: 'm1' }] })), 'move', defaultsFor)
  function Harness({ Review }) {
    const [state, setState] = React.useState(initial); rows = state
    return React.createElement(Review, { rows: state, onChange: setState, matters: [{ id: 'm1', name: 'Divorce', clients: { first_name: 'Client' } }], defaultsFor, onClose: () => closes++, onApprove: async context => { saved.push(context); if (context.source_email_subject === 'second' && fail) throw new Error('Save failed') } })
  }
  try {
    const { default: Review } = await import(file.href)
    await act(async () => root.render(React.createElement(Harness, { Review })))
    assert.equal(document.querySelectorAll('tbody tr').length, 3)
    assert.equal(document.querySelector('[aria-label="Minutes for first"]').value, '6')
    const input = document.querySelector('[aria-label="Minutes for first"]')
    await act(async () => { Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(input, '12'); input.dispatchEvent(new Event('input', { bubbles: true })) })
    await act(async () => document.querySelector('[aria-label="Include third"]').click())
    const button = label => [...document.querySelectorAll('button')].find(button => button.textContent === label)
    await act(async () => button('Approve checked entries').click())
    assert.equal(saved.length, 2); assert.equal(saved[0].billing_time, .2)
    assert.equal(rows[0].status, 'approved'); assert.equal(rows[1].status, 'pending'); assert.equal(rows[2].status, 'pending')
    assert.match(document.querySelector('[role=alert]').textContent, /Save failed/)
    fail = false
    await act(async () => button('Approve entry').click())
    assert.equal(saved[1].id, saved[2].id)
    assert.equal(rows[1].status, 'approved'); assert.equal(rows[2].status, 'pending')
    await act(async () => button('Review later').click()); assert.equal(closes, 1)
    assert.equal(rows[2].status, 'pending')
  } finally { await act(async () => root.unmount()); await fs.unlink(file); dom.window.close() }
})
