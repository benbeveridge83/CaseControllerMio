import test from 'node:test'
import assert from 'node:assert/strict'
import { runAgentLoop } from '../lib/paralegal/agent.js'
import { createToolRegistry } from '../lib/paralegal/registry.js'
import { sealContinuation, unsealContinuation } from '../lib/paralegal/continuation.js'

const env = { AI_GATEWAY_API_KEY: 'synthetic', AI_ZERO_DATA_RETENTION: 'true', PARALEGAL_SAFE_TESTING_MODE: 'true' }
const config = { env }
const registry = createToolRegistry()
const calls = (...names) => names.map((name, i) => ({ type: 'tool_use', id: name + i, name, input: {} }))
const answer = [{ type: 'text', text: 'Synthetic response' }]
function provider(...sequence) {
  const requests = []
  const fetchImpl = async (_, init) => {
    requests.push(JSON.parse(init.body))
    const content = sequence.shift()
    if (!content) throw new Error('Unexpected request')
    return { ok: true, json: async () => ({ content, stop_reason: content === answer ? 'end_turn' : 'tool_use' }) }
  }
  return { requests, fetchImpl }
}

test('voice can read and prepare a review, but even unexpected model calls cannot approve, send or mutate', async () => {
  const blocked = ['email_send', 'email_reject', 'calendar_create', 'calendar_update', 'court_parties_apply',
    'court_monitoring_remove', 'record_follow_up', 'set_reminder', 'future_write']
  const { requests, fetchImpl } = provider(calls('calendar_list', 'email_prepare', ...blocked), answer)
  const seen = []
  const ctx = new Proxy({}, { get: (_, name) => async () => { seen.push(name); return {} } })
  const result = await runAgentLoop({ voice: true, message: 'Yes, send it', registry, config, ctx, fetchImpl })
  assert.deepEqual(seen, ['listCalendarEvents', 'prepareEmail'])
  const offered = requests[0].tools.map(t => t.name)
  assert.ok(offered.includes('calendar_list') && offered.includes('email_prepare'))
  for (const name of blocked) assert.ok(!offered.includes(name))
  assert.equal(result.reviewRequired, true)
  assert.equal(requests[1].messages.at(-1).content.filter(r => JSON.parse(r.content).blocked).length, blocked.length)
})

test('voice restrictions survive navigation even if the client omits the flag on resume', async () => {
  let sends = 0
  const ctx = { sendEmail: async () => { sends++ } }
  const { fetchImpl, requests } = provider(calls('app_navigate'), calls('email_send'), answer)
  const first = await runAgentLoop({ message: 'Open matters', voice: true, config, registry, ctx, fetchImpl })
  const auth = { env, userId: 'synthetic-user' }
  const token = sealContinuation({ state: first.continuation }, auth)
  const { state } = unsealContinuation(token, auth)
  const result = await runAgentLoop({ resume: state, clientToolResults: [{ id: first.pendingClientActions[0].id, result: { ok: true } }], config, registry, ctx, fetchImpl })
  assert.equal(result.reviewRequired, true)
  assert.equal(sends, 0)
  assert.ok(requests.every(r => !r.tools.some(t => t.name === 'email_send')))
})

test('ordinary voice lookup returns a speakable final answer and typed requests keep the existing tool set', async () => {
  const { fetchImpl, requests } = provider(answer, answer)
  const result = await runAgentLoop({ message: 'Question', voice: true, registry, config, fetchImpl })
  assert.equal(result.text, 'Synthetic response')
  assert.ok(!result.reviewRequired)
  await runAgentLoop({ message: 'Question', registry, config, fetchImpl })
  assert.deepEqual(requests[1].tools.map(t => t.name), registry.names())
})
