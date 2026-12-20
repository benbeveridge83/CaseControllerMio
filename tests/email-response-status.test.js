import test from 'node:test'
import assert from 'node:assert/strict'
import { nativeResponseSentAt, matchSentResponses, recentSentResponses } from '../lib/email/responseStatus.js'
const account = 'ben@beveridgelawfirm.com'
const original = { id: 'incoming', accountEmail: account, internetMessageId: '<original@example.test>', receivedDateTime: '2026-12-04T14:00:00Z', conversationId: 'thread' }
test('Outlook original-message markers stamp only reply/reply-all with a real valid action date', () => {
  for (const verb of [102,103]) assert.equal(nativeResponseSentAt({ ...original, singleValueExtendedProperties: [{ id: 'Integer 0x1081', value: String(verb) }, { id: 'SystemTime 0x1082', value: '2026-12-04T15:00:00Z' }] }), '2026-12-04T15:00:00.000Z')
  for (const verb of [0,104,105]) assert.equal(nativeResponseSentAt({ ...original, singleValueExtendedProperties: [{ id: 'Integer 0x1081', value: String(verb) }, { id: 'SystemTime 0x1082', value: '2026-12-04T15:00:00Z' }] }), '')
  assert.equal(nativeResponseSentAt({ ...original, isDraft: true }), '')
  assert.equal(nativeResponseSentAt({ ...original, singleValueExtendedProperties: [{ id: 'Integer 0x1081', value: '102' }] }), '')
})
test('same conversation, drafts, forwards, incoming messages and replies to another email do not stamp an unrelated row', () => {
  const reply = { isDraft: false, from: { emailAddress: { address: account } }, sentDateTime: '2026-12-04T16:00:00Z', internetMessageHeaders: [{ name: 'In-Reply-To', value: original.internetMessageId }] }
  assert.ok(matchSentResponses([original], [reply], [account])[`${account}::incoming`])
  for (const patch of [{ isDraft: true }, { internetMessageHeaders: [] }, { from: { emailAddress: { address: 'client@example.test' } } }, { sentDateTime: '2026-12-03T16:00:00Z' }, { internetMessageHeaders: [{ name: 'In-Reply-To', value: '<different@example.test>' }] }]) assert.deepEqual(matchSentResponses([original], [{ ...reply, ...patch, conversationId: 'thread' }], [account]), {})
  const laterIncoming = { ...original, id: 'follow-up', internetMessageId: '<follow-up@example.test>' }
  assert.equal(Object.keys(matchSentResponses([original, laterIncoming], [reply], [account])).length, 1)
})
test('sent evidence reads metadata with bounded safe pagination and never sends or retrieves bodies', async () => {
  const calls = []
  const result = await recentSentResponses({ accountEmail: account, accessToken: 'test', since: '2026-12-04T00:00:00Z', fetchImpl: async (url, options) => { calls.push({ url: new URL(url), options }); return new Response(JSON.stringify(calls.length === 1 ? { value: [{ id: 'first' }], '@odata.nextLink': `https://graph.microsoft.com/v1.0/users('${account}')/mailFolders('sentitems')/messages?$skip=100` } : { value: [{ id: 'last' }] })) } })
  assert.equal(result.messages.length, 2)
  assert.ok(calls.every(call => call.options.method === 'GET'))
  assert.ok(!calls[0].url.searchParams.get('$select').split(',').includes('body'))
})
