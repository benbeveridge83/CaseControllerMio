import test from 'node:test'
import assert from 'node:assert/strict'
import { fallbackReviews, reviewReadCandidates, reviewFingerprint, quickReadSuggestion } from '../lib/email/readSuggestions.js'
import { readSuggestion } from '../src/email/presentation.js'
import { browseFolderPage, browseFolders, checkedPage, folderPath } from '../lib/email/browse.js'
const ben = 'ben@beveridgelawfirm.com'
const msg = (subject, fromName = '', extra = {}) => ({ id: subject, subject, fromName, accountEmail: ben, ...extra })
const response = data => ({ ok: true, status: 200, text: async () => JSON.stringify(data) })
test('recognizes the promotional examples without requiring unsubscribe in the preview', () => {
  const cases = [msg('Introducing Deep Legal Research', 'LexisNexis'), msg('Do you trust AI with your legal work?', 'Law360 Pulse'), msg('The year-end AI question', 'Thomson Reuters'), msg('Effective Trust & Estate Planning CLE discount', 'Rossdale CLE'), msg('Let Clients Hear How You Think', 'The Legal Podcast Network'), msg('28 days of holiday music for $5', 'SiriusXM'), msg('Pre-qualified line-of-credit offer', 'QuickBooks')]
  for (const message of cases) assert.ok(readSuggestion(message), message.subject)
})
test('publisher billing failures, security requests and court tasks stay out of suggestions', () => {
  for (const subject of ['ACTION REQUIRED: credit card failure', 'Please review this proposed order', 'Your brief is due tomorrow', 'Password reset verification code', 'Invoice overdue']) assert.equal(quickReadSuggestion(msg(subject, 'Law360')), '', subject)
})
test('AI interprets informational previews and returns an indexed evidence-based reason without altering mail', async () => {
  const messages = [msg('Can your client refi before final divorce?', 'Noel Cookman', { bodyPreview: 'Mortgage newsletter with lending insights.' }), msg('Please sign the agreed order', 'Opposing counsel')]
  let calls = 0
  const result = await reviewReadCandidates(messages, { generate: async args => {
    calls++; const data = JSON.parse(args.prompt)
    assert.equal(data[0].preview, messages[0].bodyPreview)
    assert.match(args.instructions, /untrusted data/)
    return { text: JSON.stringify({ decisions: [{ index: 0, suggest: true, confidence: 'high', reason: 'Optional lender marketing article.' }, { index: 1, suggest: true, confidence: 'high', reason: 'Incorrect recommendation.' }, { index: 900, suggest: true }] }) }
  } })
  assert.equal(calls, 1)
  assert.equal(result.reviews[0].reason, 'Optional lender marketing article.')
  assert.equal(result.reviews[1].reason, '', 'explicit legal action overrides the model')
  assert.equal(readSuggestion({ ...messages[0], readReview: result.reviews[0] }), result.reviews[0].reason)
})
test('AI outage and malformed output preserve rule suggestions and explain fallback', async () => {
  for (const text of ['', 'not json', '{}']) {
    const result = await reviewReadCandidates([msg('Introducing a new tool')], { generate: async () => ({ text }) })
    assert.equal(result.ai, false); assert.ok(result.warning); assert.ok(result.reviews[0].reason)
  }
  assert.notEqual(reviewFingerprint(msg('Old')), reviewFingerprint(msg('New')))
  assert.equal(fallbackReviews([msg('x')])[0].version, 2)
})
test('direct folder browsing uses the selected mailbox/folder, ignores dashboard settings and preserves provider order', async () => {
  const calls = []
  const result = await browseFolderPage({ accessToken: 'token', accountEmail: ben, folderId: 'inbox', fetchImpl: async (url, options) => { calls.push([url, options]); return response({ value: [{ id: 'provider-first' }, { id: 'provider-second' }], '@odata.nextLink': 'https://graph.microsoft.com/v1.0/users/ben%40beveridgelawfirm.com/mailFolders/inbox/messages?$skip=50' }) } })
  assert.deepEqual(result.items.map(m => m.id), ['provider-first', 'provider-second'])
  const url = new URL(calls[0][0]); assert.equal(url.searchParams.get('$orderby'), 'receivedDateTime desc')
  assert.equal(url.searchParams.has('$filter'), false)
  assert.equal(calls[0][1].method, 'GET')
  assert.ok(result.nextPage)
})
test('continuation pages cannot switch mailbox, folder or origin', () => {
  const path = folderPath(ben, 'inbox', true)
  for (const link of ['https://evil.test/v1.0/users/ben/mailFolders/inbox/messages', 'https://graph.microsoft.com/v1.0/users/office@beveridgelawfirm.com/mailFolders/inbox/messages', 'https://graph.microsoft.com/v1.0/users/ben@beveridgelawfirm.com/mailFolders/other/messages']) assert.throws(() => checkedPage(link, path), /Invalid/)
})
test('folder listing follows pagination and independently loads subfolders', async () => {
  const urls = []
  const result = await browseFolders({ accountEmail: ben, accessToken: 't', parentId: 'inbox', fetchImpl: async url => { urls.push(url); return response(urls.length === 1 ? { value: [{ id: 'a' }], '@odata.nextLink': `https://graph.microsoft.com/v1.0/users/${ben}/mailFolders/inbox/childFolders?$skip=100` } : { value: [{ id: 'b' }] }) } })
  assert.deepEqual(result.map(x => x.id), ['a','b'])
  assert.ok(urls.every(u => u.includes('/inbox/childFolders')))
})

test('Outlook OData next links keep Ben Inbox first page visible and load subsequent pages', async () => {
  const path = folderPath(ben, 'inbox', true)
  const next = `https://graph.microsoft.com/v1.0/users('${encodeURIComponent(ben)}')/mailFolders('inbox')/messages?$top=50&$skip=50`
  const calls = []
  const fetchImpl = async url => { calls.push(url); return response(calls.length === 1 ? { value: [{ id: 'first' }], '@odata.nextLink': next } : { value: [{ id: 'second' }] }) }
  const first = await browseFolderPage({ accountEmail: ben, folderId: 'inbox', accessToken: 'test', fetchImpl })
  assert.deepEqual(first.items, [{ id: 'first' }])
  assert.equal(first.nextPage, checkedPage(next, path))
  const second = await browseFolderPage({ accountEmail: ben, folderId: 'inbox', nextPage: first.nextPage, accessToken: 'test', fetchImpl })
  assert.deepEqual(second.items, [{ id: 'second' }])
  assert.equal(second.nextPage, '')
  assert.equal(calls.length, 2)
  assert.equal(new URL(calls[1]).searchParams.get('$skip'), '50')
})
test('OData and slash paths allow only the same mailbox/folder, preserving opaque ID case', () => {
  const path = folderPath(ben, 'inbox', true)
  assert.ok(checkedPage(`https://graph.microsoft.com/v1.0/users/${ben}/mailFolders('Inbox')/messages?$skip=50`, path))
  assert.ok(checkedPage(`https://graph.microsoft.com/v1.0/users('${ben.toUpperCase()}')/mailFolders('Canonical-ID')/messages?$skip=50`, path, { folderAliases: ['Canonical-ID'] }))
  assert.ok(checkedPage(`https://graph.microsoft.com/v1.0/users('${ben}')/mailFolders('Aa%2FB%2B%3D')/messages?$skip=50`, folderPath(ben, 'Aa/B+=', true)))
  for (const link of [
    `https://graph.microsoft.com/v1.0/users('office@beveridgelawfirm.com')/mailFolders('inbox')/messages?$skip=50`,
    `https://graph.microsoft.com/v1.0/users('${ben}')/mailFolders('other')/messages?$skip=50`,
    `https://graph.microsoft.com/v1.0/me/mailFolders('inbox')/messages?$skip=50`,
    `https://graph.microsoft.com/v1.0/users('${ben}')/mailFolders('canonical-id')/messages?$skip=50`,
    `https://attacker@graph.microsoft.com/v1.0/users('${ben}')/mailFolders('inbox')/messages?$skip=50`,
    'not a URL',
  ]) assert.throws(() => checkedPage(link, path, { folderAliases: ['Canonical-ID'] }), /Invalid/)
})
test('OData folder-list pagination accepts Graph collection key syntax', async () => {
  let calls = 0
  const result = await browseFolders({ accountEmail: ben, accessToken: 'test', fetchImpl: async () => response(++calls === 1 ? { value: [{ id: 'first' }], '@odata.nextLink': `https://graph.microsoft.com/v1.0/users('${ben}')/mailFolders?$skip=100` } : { value: [{ id: 'second' }] }) })
  assert.deepEqual(result.map(f => f.id), ['first','second'])
})
