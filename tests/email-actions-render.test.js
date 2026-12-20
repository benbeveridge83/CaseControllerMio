import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { transformWithOxc } from 'vite'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { fallbackReviews } from '../lib/email/readSuggestions.js'
import { emailDocument } from '../src/email/presentation.js'

test('email reader, matter navigation, time defaults and partial bulk moves preserve mailbox identity', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://mio.test/#email' })
  for (const key of ['window','document','localStorage','Event','DOMParser','HTMLElement']) globalThis[key] = dom.window[key]
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const emailClient = {}, supabase = {}
  globalThis.__emailTestClient = emailClient; globalThis.__emailTestSupabase = supabase
  const ben = 'ben@beveridgelawfirm.com', service = 'service@beveridgelawfirm.com'
  const messages = [ben, service].map(accountEmail => ({ id: 'same-id', accountEmail, folderId: 'inbox', folderName: 'Inbox', subject: 'Proposed order', from: 'client@example.test', bodyPreview: 'Please see attached order', receivedDateTime: '2026-12-03T14:00:00Z' }))
  messages[0].responseSentAt = '2026-12-04T15:00:00Z'
  messages[0].hasAttachments = true
  const matters = [{ id: 'm1', name: 'Divorce 12345', extra_info: { opposing_parties: [{ counsel: { name: 'Counsel', email: 'counsel@example.test' } }] }, clients: { first_name: 'Muhammed', last_name: 'Sallah', email: 'client@example.test' } }]
  const moved = [], billed = [], drafted = [], destinations = []
  Object.assign(emailClient, {
    status: async () => ({ accounts: [{ accountEmail: ben }] }), folders: async () => ({ folders: [] }), getSettings: async () => ({ settings: {} }), resolutions: async () => ({ resolutions: {} }), messages: async () => ({ messages }),
    classify: async () => ({ categories: ['orders'], topics: {} }),
    message: async (id, accountEmail) => ({ message: { ...messages.find(m => m.accountEmail === accountEmail), attachments: accountEmail === ben ? [{ id: 'notice-id', name: 'Notice.pdf', size: 1024 }] : [], bodyType: 'html', body: '<p>Hello Ben,<br>Please review.</p><script>alert(1)</script><img src="https://tracking.test/pixel">' } }),
    moveToRead: async (id, accountEmail, destinationId) => { moved.push([id, accountEmail]); destinations.push(destinationId); if (accountEmail === service && !destinationId) throw Object.assign(new Error('Choose Service Read folder'), { code: 'READ_FOLDER_AMBIGUOUS', folders: [{ id: 'inbox-read', path: 'Inbox / Read' }, { id: 'archive-read', path: 'Archive / Read' }] }) },
    draft: async message => { drafted.push(message); return { body: `Reply draft for ${message.accountEmail}` } },
  })
  supabase.from = () => ({ select: () => ({ order: async () => ({ data: matters }) }) })
  const folderPath = new URL('../src/email/.email-folder-actions-test.mjs', import.meta.url)
  const folderSource = await fs.readFile(new URL('../src/email/FolderBrowser.jsx', import.meta.url), 'utf8')
  await fs.writeFile(folderPath, (await transformWithOxc(folderSource.replace("import { emailClient } from './emailClient.js'", 'const emailClient = globalThis.__emailTestClient'), 'FolderBrowser.jsx', { jsx: { runtime: 'automatic' } })).code)
  const floatingPath = new URL('../src/email/.email-floating-test.mjs', import.meta.url)
  await fs.writeFile(floatingPath, (await transformWithOxc(await fs.readFile(new URL('../src/email/FloatingContents.jsx', import.meta.url), 'utf8'), 'FloatingContents.jsx', { jsx: { runtime: 'automatic' } })).code)
  const componentPath = new URL('../src/email/.email-actions-test.mjs', import.meta.url)
  const source = await fs.readFile(new URL('../src/email/EmailDashboard.jsx', import.meta.url), 'utf8')
  await fs.writeFile(componentPath, (await transformWithOxc(source.replace("import EmailAssignment from './EmailAssignment.jsx'", 'const EmailAssignment = () => null').replace("import EmailSignatureSettings from './EmailSignatureSettings.jsx'", 'const EmailSignatureSettings = () => null').replace("import { createAssignmentClient } from './assignmentClient.js'", 'const createAssignmentClient = () => ({load: async () => ({})})').replace("import { loadSignatures } from './signatureClient.js'", 'const loadSignatures = async () => ({})').replace("import EmailArchive from './EmailArchive.jsx'", 'const EmailArchive = () => null').replace("import './emailDashboard.css'", '').replace("import FloatingContents, { contentsJump } from './FloatingContents.jsx'", "import FloatingContents, { contentsJump } from './.email-floating-test.mjs'").replace("import ReplyComposer from './ReplyComposer.jsx'", 'const ReplyComposer = props => { globalThis.__emailReplyProps = props; return null }').replace("import EmailBillingReview from './EmailBillingReview.jsx'", 'const EmailBillingReview = () => null').replace("import FolderBrowser from './FolderBrowser.jsx'", "import FolderBrowser from './.email-folder-actions-test.mjs'").replace("import { emailClient } from './emailClient.js'", 'const emailClient = globalThis.__emailTestClient').replace("import { supabase } from '../supabaseClient.js'", 'const supabase = globalThis.__emailTestSupabase'), 'EmailDashboard.jsx', { jsx: { runtime: 'automatic' } })).code)
  const root = createRoot(document.getElementById('root'))
  const archiveService = { saveConversation: async () => ({ count: 1, saved: 0, results: [] }), list: async () => [] }
  try {
    const { default: Dashboard } = await import(componentPath.href)
    await act(async () => { root.render(React.createElement(Dashboard, { userId: 'u1', onAddTime: context => billed.push(context), archiveService, archiveDefaultsFor: () => 'All Matters/Test' })); await new Promise(r => setTimeout(r, 25)) })
    assert.equal(document.querySelectorAll('.mio-email-row').length, 2)
    assert.match(document.querySelectorAll('.mio-email-row')[0].textContent, /Ben/)
    assert.equal(document.querySelector('.mio-email-account-column span').textContent, ben)
    assert.equal(document.querySelector('.mio-email-folder-column span').textContent, 'Inbox')
    const button = (label, parent = document) => [...parent.querySelectorAll('button')].find(b => b.textContent === label || (b.getAttribute('role') === 'tab' && b.textContent.replace(/ \((?:\d+|…)\)$/, '') === label))
    assert.match(document.querySelector('.mio-email-response-stamp').textContent, /Response sent on Dec 4, 2026.*9:00 AM Central/)
    assert.equal(button('Orders').textContent, 'Orders (2)')
    assert.equal(button('By Matter').textContent, 'By Matter (2)')
    await act(async () => button('Reply').click())
    assert.equal(JSON.parse(localStorage.getItem('mio-email-billing-review-v1:u1') || '[]').length, 0, 'Opening a reply does not propose billing')
    await act(async () => globalThis.__emailReplyProps.onSubmitted({ draftKey: 'accepted-reply-test' }))
    assert.ok(document.querySelector('[aria-label="Move original email after replying"]'))
    assert.equal(moved.length, 0, 'A normal reply waits for the move choice')
    await act(async () => button('Keep in current folder').click())
    assert.equal(document.querySelector('[aria-label="Move original email after replying"]'), null)
    const replyBilling = JSON.parse(localStorage.getItem('mio-email-billing-review-v1:u1') || '[]')
    assert.equal(replyBilling.length, 1); assert.equal(replyBilling[0].action, 'reply'); assert.equal(replyBilling[0].matter_id, 'm1')
    await act(async () => button('New email').click())
    assert.equal(globalThis.__emailReplyProps.composeNew, true)
    await act(async () => globalThis.__emailReplyProps.onSubmitted({ draftKey: 'new-mail-draft', subject: 'New client email', bodyText: 'Please review', to: ['client@example.test'], cc: [] }))
    const newBilling = JSON.parse(localStorage.getItem('mio-email-billing-review-v1:u1') || '[]').find(row => row.action === 'new')
    assert.equal(newBilling.matter_id, 'm1'); assert.equal(newBilling.minutes, 6)
    const mailboxFilter = document.querySelector('[aria-label="Filter mailbox"]')
    await act(async () => { mailboxFilter.value = service; mailboxFilter.dispatchEvent(new Event('change', { bubbles: true })) })
    assert.equal(button('Orders').textContent, 'Orders (1)')
    await act(async () => { mailboxFilter.value = ''; mailboxFilter.dispatchEvent(new Event('change', { bubbles: true })) })
    assert.equal(button('Orders').textContent, 'Orders (2)')
    emailClient.browseFolders = async () => ({ folders: [{ id: 'inbox', name: 'Inbox' }] })
    emailClient.browseMessages = async () => ({ messages: [{ id: 'folder-only', accountEmail: ben, subject: 'Folder-only email', from: 'client@example.test' }], folder: { totalItemCount: 114, childFolderCount: 14 } })
    await act(async () => button('Browse folders').click())
    assert.equal(button('Browse folders').textContent, 'Browse folders (114)')
    assert.equal(button('Orders').textContent, 'Orders (2)', 'Browsing a different dataset must not alter dashboard tab counts')
    await act(async () => button('Move to Read').click())
    assert.equal(button('Browse folders').textContent, 'Browse folders (113)')
    assert.match(document.querySelector('.mio-email-folder-content header').textContent, /0 loaded of 113/)
    const billedBeforeNewsletter = JSON.parse(localStorage.getItem('mio-email-billing-review-v1:u1') || '[]').length
    emailClient.browseMessages = async () => ({ messages: [{ id: 'newsletter', accountEmail: ben, subject: "Last Night's Update", from: 'newsletter@example.test' }], folder: { totalItemCount: 1, childFolderCount: 0 } })
    await act(async () => button('Refresh folder').click())
    await act(async () => button('Move to Read').click())
    assert.deepEqual(moved.at(-1), ['newsletter', ben], 'Unassigned mail can move without a matter folder')
    assert.equal(JSON.parse(localStorage.getItem('mio-email-billing-review-v1:u1') || '[]').length, billedBeforeNewsletter, 'Unassigned mail creates no billing proposal')
    archiveService.saveConversation = async () => { throw new Error('Matter folder missing') }
    emailClient.browseMessages = async () => ({ messages: [{ id: 'matched-no-folder', accountEmail: ben, subject: 'Matter email', from: 'client@example.test', conversationId: 'conversation-1' }], folder: { totalItemCount: 1, childFolderCount: 0 } })
    await act(async () => button('Refresh folder').click())
    await act(async () => button('Move to Read').click())
    assert.deepEqual(moved.at(-1), ['matched-no-folder', ben], 'A filing failure does not block an Outlook move')
    assert.match(document.body.textContent, /1 conversation\(s\) still need filing/)
    archiveService.saveConversation = async () => ({ count: 1, saved: 0, results: [] })
    moved.length = 0; destinations.length = 0
    await act(async () => button('Orders').click())
    await act(async () => button('◷ Time').click())
    assert.deepEqual(billed.pop(), { entry_type: 'time', matter_id: 'm1', billing_time: .1, description: 'Respond to matter email' })
    await act(async () => document.querySelector('.mio-email-row-main').click())
    const dialog = document.querySelector('[role=dialog]')
    assert.ok(dialog)
    assert.equal(dialog.querySelector('[aria-label="Attachments"]').textContent.includes('Notice.pdf'), true)
    assert.ok(dialog.querySelector('.mio-email-reader-attachments').compareDocumentPosition(dialog.querySelector('.mio-email-reader-tools')) & 4, 'Email and attachments appear before reply controls')
    const frame = dialog.querySelector('iframe')
    assert.ok(frame.srcdoc.includes('Hello Ben'))
    assert.ok(!frame.srcdoc.includes('<script>'))
    assert.ok(!frame.srcdoc.includes('https://tracking.test'))
    assert.ok(!frame.getAttribute('sandbox').includes('allow-scripts'))
    await act(async () => button('◷ Add time', dialog).click())
    assert.equal(document.querySelector('[role=dialog]'), null)
    assert.equal(billed.pop().matter_id, 'm1')
    await act(async () => button('By Matter').click())
    const link = document.querySelector('nav[aria-label="Email matter contents"] a')
    assert.match(link.textContent, /Muhammed Sallah/)
    assert.match(link.textContent, /Divorce 12345/)
    let scrolled = false
    document.getElementById('email-matter-m1').scrollIntoView = () => { scrolled = true }
    await act(async () => link.click())
    assert.equal(scrolled, true)
    await act(async () => document.querySelector('[aria-label="Select all visible emails"]').click())
    assert.match(document.querySelector('.mio-email-bulk').textContent, /2 selected \(Ben: 1 · Service: 1\)/)
    await act(async () => button('Move selected to Read').click())
    assert.deepEqual(moved, [['same-id', ben], ['same-id', service]])
    assert.equal(document.querySelectorAll('.mio-email-row').length, 1)
    assert.equal(button('Orders').textContent, 'Orders (1)')
    assert.equal(button('By Matter').textContent, 'By Matter (1)')
    const moveBilling = JSON.parse(localStorage.getItem('mio-email-billing-review-v1:u1') || '[]').filter(row => row.action === 'move')
    assert.equal(moveBilling.length, 3, 'An Outlook move bills once even if filing needs retry; a failed Outlook move does not bill')
    assert.ok(moveBilling.every(row => row.accountEmail === ben && row.minutes === 6))
    assert.match(document.querySelector('.mio-email-row').textContent, /Service/)
    assert.equal(document.querySelector('.mio-email-row-select').checked, true)
    assert.match(document.querySelector('[role=alert]').textContent, /Choose Service Read/)
    const readChoice = document.querySelector('[aria-label="Read folder for Service"]')
    assert.ok(readChoice)
    assert.match(readChoice.textContent, /Inbox \/ Read/)
    await act(async () => { readChoice.value = 'inbox-read'; readChoice.dispatchEvent(new Event('change', { bubbles: true })) })
    await act(async () => button('Save Read destination').click())
    await act(async () => button('Move selected to Read').click())
    assert.equal(destinations.at(-1), 'inbox-read')
    assert.equal(document.querySelectorAll('.mio-email-row').length, 0)

    messages.push({ id: 'optional', accountEmail: ben, subject: 'Ideas for a smoother workday', from: 'ideas@example.test', bodyPreview: 'A brief article with optional suggestions.' })
    let reviews = 0
    emailClient.reviewRead = async batch => { reviews++; return { reviews: fallbackReviews(batch).map(r => r.id === 'optional' ? { ...r, reason: 'Optional informational article; no reply requested.', ai: true } : r) } }
    await act(async () => button('Refresh emails').click())
    await act(async () => button('Suggested for Read').click())
    assert.ok(reviews > 0, 'Suggested for Read invokes the separate AI review')
    assert.equal(document.querySelectorAll('.mio-email-row').length, 1)
    assert.match(document.querySelector('.mio-email-row').textContent, /Ideas for a smoother workday/)
    assert.match(document.querySelector('.mio-email-row').textContent, /Optional informational article/)
    assert.equal(button('Classify more…'), undefined, 'Read review does not require category classification')
    messages.push({ id: 'opposing-email', accountEmail: ben, subject: 'Opposing counsel update', from: 'counsel@example.test', to: ['client@example.test'] })
    messages.push({ id: 'firm-email', accountEmail: ben, subject: 'Sent to client', from: ben, to: ['client@example.test'], cc: ['counsel@example.test'] })
    await act(async () => button('Refresh emails').click())
    await act(async () => button('From clients').click())
    assert.equal(document.querySelectorAll('.mio-email-row').length, 2)
    assert.ok(!document.querySelector('.mio-email-list').textContent.includes('Sent to client'))
    await act(async () => button('From opposing counsel').click())
    assert.equal(document.querySelectorAll('.mio-email-row').length, 1)
    assert.match(document.querySelector('.mio-email-row').textContent, /Opposing counsel update/)
    assert.ok(document.querySelector('.mio-email-row').textContent.includes('Move to Read'))
    assert.ok(document.querySelector('.mio-email-row').textContent.includes('Time'))
    await act(async () => button('From clients').click())
    await act(async () => document.querySelector('[aria-label="Select all visible emails"]').click())
    await act(async () => button('Draft replies to selected').click())
    assert.equal(drafted.length, 2)
    assert.ok(drafted.every(m => m.body.includes('Hello Ben')), 'drafts use full retrieved messages')
    await act(async () => button('Email drafted').click())
    assert.equal(document.querySelectorAll('.mio-email-row').length, 2)
    assert.match(document.querySelector('.mio-email-row').textContent, /Reply drafted/)
    await act(async () => document.querySelector('.mio-email-row-main').click())
    assert.ok(document.querySelector('[aria-label="Edit suggested reply"]').value.includes('Reply draft'))
    assert.equal(JSON.parse(localStorage.getItem('mio-email-reply-drafts-v1:u1') || '{}')[`${ben}::same-id`], `Reply draft for ${ben}`)
    await act(async () => button('Close').click())
    messages.push({ id: 'efile', accountEmail: service, subject: 'Filing Submitted for Case 143042-F', from: 'no-reply@efilingmail.tylertech.cloud' })
    messages.push({ id: 'research', accountEmail: ben, subject: 'Daily Case Activity Summary', from: 'no-reply@research.txcourts.gov' })
    await act(async () => button('Refresh emails').click())
    await act(async () => button('E-filing and Research').click())
    assert.equal(document.querySelectorAll('.mio-email-system-section').length, 2)
    assert.equal(document.querySelectorAll('.mio-email-system-section .mio-email-row').length, 2)
    const systemIndex = document.querySelector('nav[aria-label="E-filing and Research contents"]')
    assert.equal(systemIndex.querySelectorAll('a').length, 2)
    assert.match(document.getElementById('email-system-efile').textContent, /Filing Submitted/)
    assert.match(document.getElementById('email-system-research').textContent, /Daily Case Activity/)
    let jumped = false
    document.getElementById('email-system-research').scrollIntoView = () => { jumped = true }
    await act(async () => systemIndex.querySelectorAll('a')[1].click())
    assert.equal(jumped, true)
    assert.equal(window.location.hash, '#email')
    await act(async () => systemIndex.querySelector('button').click())
    assert.equal(systemIndex.querySelector('button').getAttribute('aria-expanded'), 'false')
    messages.push({ id: 'voicemail', accountEmail: ben, subject: 'PBX Voicemail Notification: 101', from: 'pbx@example.test' })
    await act(async () => button('Refresh emails').click())
    assert.equal(button('Voicemails').textContent, 'Voicemails (1)')
    await act(async () => button('Voicemails').click())
    assert.equal(document.querySelectorAll('.mio-email-row').length, 1)
    assert.match(document.querySelector('.mio-email-row').textContent, /PBX Voicemail/)
    messages.push({ id: 'post-reply', accountEmail: service, folderName: 'Inbox', subject: 'Combined reply action', from: 'client@example.test' })
    await act(async () => button('Refresh emails').click())
    await act(async () => button('By Matter').click())
    const combinedRow = [...document.querySelectorAll('.mio-email-row')].find(row => row.textContent.includes('Combined reply action'))
    assert.ok(combinedRow)
    let attempts = 0
    emailClient.moveToRead = async (id, accountEmail, destinationId) => { moved.push([id, accountEmail]); destinations.push(destinationId); if (++attempts === 1) throw new Error('Temporary move failure') }
    const before = JSON.parse(localStorage.getItem('mio-email-billing-review-v1:u1') || '[]').length
    const movedBefore = moved.length
    await act(async () => button('Reply and move to Read', combinedRow).click())
    assert.equal(globalThis.__emailReplyProps.moveAfterSend, true)
    assert.equal(globalThis.__emailReplyProps.suggestReply, false)
    assert.equal(globalThis.__emailReplyProps.initialText, '')
    assert.equal(moved.length, movedBefore, 'Reply selection or a cancelled/failed send cannot move the original')
    await act(async () => globalThis.__emailReplyProps.onSubmitted({ draftKey: 'combined-reply' }))
    assert.deepEqual(moved.at(-1), ['post-reply', service])
    assert.ok(document.querySelector('[aria-label="Move original email after replying"]'))
    assert.match(document.querySelector('.mio-email-post-reply [role=alert]').textContent, /Temporary move failure/)
    await act(async () => button('Move original to Read').click())
    assert.equal(attempts, 2)
    assert.equal(document.querySelector('[aria-label="Move original email after replying"]'), null)
    const after = JSON.parse(localStorage.getItem('mio-email-billing-review-v1:u1') || '[]')
    assert.equal(after.length, before + 1, 'Reply plus movement, including retry, is exactly one proposal')
    assert.equal(after.at(-1).action, 'reply'); assert.equal(after.at(-1).minutes, 6)
    messages.push({ id: 'ai-post-reply', accountEmail: ben, folderName: 'Inbox', subject: 'AI combined reply action', from: 'client@example.test' })
    await act(async () => button('Refresh emails').click())
    const aiRow = [...document.querySelectorAll('.mio-email-row')].find(row => row.textContent.includes('AI combined reply action'))
    assert.ok(aiRow)
    const beforeAI = JSON.parse(localStorage.getItem('mio-email-billing-review-v1:u1') || '[]').length
    await act(async () => button('Draft reply and move to Read', aiRow).click())
    assert.equal(globalThis.__emailReplyProps.suggestReply, true)
    assert.equal(globalThis.__emailReplyProps.moveAfterSend, true)
    await act(async () => globalThis.__emailReplyProps.onSubmitted({ draftKey: 'ai-combined-reply' }))
    assert.deepEqual(moved.at(-1), ['ai-post-reply', ben])
    assert.equal(JSON.parse(localStorage.getItem('mio-email-billing-review-v1:u1') || '[]').length, beforeAI + 1)
    messages.push({ id: 'hearing-review', accountEmail: ben, subject: 'Notice of Hearing', from: 'court@example.test', receivedDateTime: '2026-12-09T12:00:00Z', bodyPreview: 'The hearing is set for January 19, 2027 at 9 AM.' })
    messages.push({ id: 'proposed-hearing', accountEmail: service, subject: 'Proposed entry hearing', from: 'court@example.test', bodyPreview: 'Available hearing date is February 2 at 10 AM. Would that work?' })
    await act(async () => button('Refresh emails').click())
    assert.ok(document.querySelector('.mio-email-settings-banner'))
    assert.equal(button('Hearing & setting alerts').textContent, 'Hearing & setting alerts (2)')
    await act(async () => { const filter = document.querySelector('[aria-label="Filter mailbox"]'); filter.value = ben; filter.dispatchEvent(new Event('change', { bubbles: true })) })
    await act(async () => button('Review hearing & setting alerts').click())
    assert.equal(document.querySelector('[aria-label="Filter mailbox"]').value, '')
    assert.equal(document.querySelectorAll('.mio-email-setting-flagged').length, 2)
    assert.match(document.querySelector('.mio-email-setting-stamp').textContent, /January 19, 2027/)
    const hearingRow = [...document.querySelectorAll('.mio-email-row')].find(row => row.textContent.includes('Notice of Hearing'))
    await act(async () => button('Mark setting reviewed', hearingRow).click())
    assert.equal(button('Hearing & setting alerts').textContent, 'Hearing & setting alerts (1)')
    assert.ok(JSON.parse(localStorage.getItem('mio-email-setting-reviews-v1:u1') || '{}')[`${ben}::hearing-review`])
    await act(async () => document.querySelector('.mio-email-setting-help input').click())
    assert.equal(button('Hearing & setting alerts').textContent, 'Hearing & setting alerts (2)')
    const reviewedRow = [...document.querySelectorAll('.mio-email-row')].find(row => row.textContent.includes('Notice of Hearing'))
    assert.match(reviewedRow.textContent, /Setting alert reviewed/)
    await act(async () => button('Reopen setting alert', reviewedRow).click())
    assert.equal(document.querySelectorAll('.mio-email-setting-flagged').length, 2)
    messages.find(message => message.id === 'hearing-review').bodyPreview = 'The hearing is set for January 20, 2027 at 9 AM.'
    await act(async () => button('Refresh emails').click())
    assert.match(document.querySelector('.mio-email-setting-stamp').textContent, /January 20, 2027/)







  } finally {
    await act(async () => root.unmount())
    delete globalThis.__emailTestClient; delete globalThis.__emailTestSupabase
    await fs.unlink(floatingPath).catch(() => {}); await fs.unlink(componentPath)
    await fs.unlink(folderPath)
    dom.window.close()
  }
})

test('email HTML removes active content, unsafe links and event handlers', () => {
  const dom = new JSDOM(''); globalThis.DOMParser = dom.window.DOMParser
  const html = emailDocument('<p onclick="run()">Hi</p><a href="javascript:run()">click</a><form action="https://evil.test"><input></form><iframe src="https://evil.test"></iframe><img src="https://evil.test/pixel"><a href="https://example.test">Safe link</a>')
  assert.ok(!/onclick|javascript:|<iframe|<form|<input|evil\.test/.test(html))
  assert.ok(html.includes('https://example.test'))
  assert.ok(html.includes("default-src 'none'"))
  dom.window.close()
})
