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
