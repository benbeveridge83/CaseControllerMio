import test from 'node:test'
import assert from 'node:assert/strict'
import { findReadFolder, moveMessageToRead } from '../lib/email/readFolder.js'
import { emailTimeContext, readSuggestion } from '../src/email/presentation.js'
const response = value => ({ ok: true, status: 200, text: async () => JSON.stringify(value) })
test('same message id in two mailboxes moves to the source-specific Read folder only', async () => {
  const calls = []
  const fetchImpl = async (url, options) => {
    calls.push([url, options])
    const account = decodeURIComponent(new URL(url).pathname.split('/')[3])
    return response(options.method === 'POST' ? { id: 'moved' } : { value: [{ id: `${account}:Read`, displayName: 'Read' }] })
  }
  for (const accountEmail of ['ben@beveridgelawfirm.com', 'service@beveridgelawfirm.com']) await moveMessageToRead({ accessToken: 'token', accountEmail, messageId: 'same-id', fetchImpl })
  const posts = calls.filter(([, o]) => o.method === 'POST')
  assert.equal(posts.length, 2)
  for (const [url, options] of posts) {
    const account = decodeURIComponent(new URL(url).pathname.split('/')[3])
    assert.equal(JSON.parse(options.body).destinationId, `${account}:Read`)
    assert.ok(url.endsWith('/messages/same-id/move'))
    assert.ok(!url.includes('/me/'))
    assert.equal(JSON.parse(options.body).isRead, undefined, 'moving does not mark read')
  }
})
test('Read folder resolution supports pagination and Inbox subfolders, preferring a root match', async () => {
  const fetchImpl = async url => response(url.includes('childFolders') ? { value: [{ id: 'nested-read', displayName: 'Read' }] } : { value: [{ id: 'inbox', displayName: 'Inbox', childFolderCount: 1 }] })
  assert.equal((await findReadFolder({ accountEmail: 'a@b.test', accessToken: 'x', fetchImpl })).id, 'nested-read')
  let call = 0
  const paged = async () => response(++call === 1 ? { value: [], '@odata.nextLink': 'https://graph.microsoft.com/v1.0/users/a/mailFolders?$skip=100' } : { value: [{ id: 'root-read', displayName: 'Read' }] })
  assert.equal((await findReadFolder({ accountEmail: 'a@b.test', accessToken: 'x', fetchImpl: paged })).id, 'root-read')
})
test('missing and ambiguous Read folders never trigger a move', async () => {
  for (const folders of [[], [{ id: '1', displayName: 'Read' }, { id: '2', displayName: 'Read' }]]) {
    let posted = false
    await assert.rejects(() => moveMessageToRead({ accountEmail: 'a@b.test', messageId: 'm', accessToken: 'x', fetchImpl: async (_u, o) => { if (o.method === 'POST') posted = true; return response({ value: folders }) } }))
    assert.equal(posted, false)
  }
})
test('foreign folder pagination is rejected before a credential could leave Graph', async () => {
  let calls = 0
  await assert.rejects(() => findReadFolder({ accountEmail: 'a', accessToken: 'x', fetchImpl: async () => { calls++; return response({ '@odata.nextLink': 'https://evil.test/token' }) } }), /Invalid/)
  assert.equal(calls, 1)
})
test('time defaults never guess between multiple matters; suggested moves avoid deadlines', () => {
  assert.deepEqual(emailTimeContext({ matches: [{ matterId: 'm1' }] }), { entry_type: 'time', matter_id: 'm1', billing_time: .1, description: 'Respond to matter email' })
  assert.equal(emailTimeContext({ matches: [{ matterId: 'm1' }, { matterId: 'm2' }] }).matter_id, '')
  assert.equal(emailTimeContext({}, 'm2').matter_id, 'm2')
  assert.ok(readSuggestion({ subject: 'Weekly newsletter', categories: ['general'] }))
  assert.equal(readSuggestion({ subject: 'Newsletter: payment failed, action required' }), '')
  assert.ok(readSuggestion({ id: 'm', categories: ['orders'] }, { 'm::orders': { resolved: true } }))
})


test('ambiguous Read folders return full paths and a deliberate source-mailbox choice resolves the move', async () => {
  const accountEmail = 'service@beveridgelawfirm.com'
  const fetchImpl = async (url, options) => {
    const path = decodeURIComponent(new URL(url).pathname)
    if (options.method === 'POST') { assert.equal(JSON.parse(options.body).destinationId, 'inbox-read'); assert.ok(path.includes('/users/service@beveridgelawfirm.com/messages/')); return response({ id: 'moved' }) }
    if (path.endsWith('/mailFolders/inbox-read')) return response({ id:'inbox-read',displayName:'Read' })
    if (path.includes('/inbox/childFolders')) return response({ value:[{id:'inbox-read',displayName:'Read'}] })
    if (path.includes('/archive/childFolders')) return response({ value:[{id:'archive-read',displayName:'Read'}] })
    return response({ value:[{id:'inbox',displayName:'Inbox',childFolderCount:1},{id:'archive',displayName:'Archive',childFolderCount:1}] })
  }
  await assert.rejects(() => findReadFolder({ accountEmail, accessToken:'t',fetchImpl }), err => err.code === 'READ_FOLDER_AMBIGUOUS' && err.folders.some(f => f.path === 'Inbox / Read') && err.folders.some(f => f.path === 'Archive / Read'))
  const result = await moveMessageToRead({ accountEmail,accessToken:'t',messageId:'m',preferredFolderId:'inbox-read',fetchImpl })
  assert.equal(result.destination.id,'inbox-read')
})
