import test from 'node:test'
import assert from 'node:assert/strict'
import { createToolRegistry } from '../lib/paralegal/registry.js'
import { resolveModel, resolveConfig, assertConfidentiality, toAnthropicTools, parseAnthropicResponse, describeConfig, resolveAuth } from '../lib/paralegal/providers.js'
import { runAgentLoop, buildInitialMessages, sanitizeSnapshotForSynthetic, redactSensitive } from '../lib/paralegal/agent.js'
import { syntheticNeedToSetSnapshot } from '../lib/paralegal/syntheticSnapshot.js'

function jsonResponse(data, ok = true, status = 200) {
  return { ok, status, json: async () => data }
}

test('registry merges paralegal, court, onedrive, and navigation tools without duplicates', () => {
  const registry = createToolRegistry()
  const names = registry.names()
  assert.equal(names.length, 35)
  assert.ok(registry.has('need_to_set_list'))
  assert.ok(registry.has('court_docket_retrieve'))
  assert.ok(registry.has('court_parties_apply'))
  assert.ok(registry.has('onedrive_find_matter_folder'))
  assert.ok(registry.has('recordings_search'))
  assert.ok(registry.has('recordings_get'))
  assert.ok(registry.has('recordings_segments'))
  assert.ok(registry.has('app_navigate'))
  assert.ok(registry.has('app_open_matter'))
  assert.ok(registry.clientToolNames().has('app_navigate'))
  assert.equal(new Set(names).size, names.length)
})

test('registry dispatch routes to the correct dispatcher', async () => {
  const registry = createToolRegistry()
  const calls = []
  const ctx = { listTasks: async () => { calls.push('listTasks'); return { source: 'need-to-set', tasks: [] } } }
  await registry.dispatch('need_to_set_list', {}, ctx)
  assert.deepEqual(calls, ['listTasks'])
  await assert.rejects(registry.dispatch('nope', {}, ctx), /Unknown tool/)
})

test('registry dispatches OneDrive tools', async () => {
  const registry = createToolRegistry()
  const calls = []
  const ctx = { findMatterFolder: async (a) => { calls.push(a); return { id: 'f1' } } }
  await registry.dispatch('onedrive_find_matter_folder', { matterName: 'Smith' }, ctx)
  assert.deepEqual(calls, [{ matterName: 'Smith' }])
})

test('registry rejects duplicate registration', () => {
  const registry = createToolRegistry()
  assert.throws(() => registry.register({ function: { name: 'need_to_set_list' } }, () => {}), /already registered/)
})

test('resolveModel handles gateway-prefixed, bare, and alternate vendors', () => {
  assert.equal(resolveModel('anthropic/claude-sonnet-5.5').provider, 'anthropic')
  assert.equal(resolveModel('claude-sonnet-5').gatewayModel, 'anthropic/claude-sonnet-5')
  assert.equal(resolveModel('openai/gpt-4o').provider, 'openai')
  assert.equal(resolveModel('deepseek-chat').provider, 'deepseek')
  assert.equal(resolveModel('').provider, 'anthropic')
})

test('assertConfidentiality blocks unapproved providers when zero retention is required', () => {
  assert.doesNotThrow(() => assertConfidentiality({ provider: 'anthropic', zeroRetention: true }))
  assert.throws(() => assertConfidentiality({ provider: 'openai', zeroRetention: true }), /not been approved/)
  assert.doesNotThrow(() => assertConfidentiality({ provider: 'openai', zeroRetention: false }))
})

test('toAnthropicTools converts OpenAI function schemas', () => {
  const tools = toAnthropicTools([{ type: 'function', function: { name: 'x', description: 'd', parameters: { type: 'object', properties: { a: { type: 'string' } } } } }])
  assert.equal(tools[0].name, 'x')
  assert.equal(tools[0].description, 'd')
  assert.equal(tools[0].input_schema.properties.a.type, 'string')
})

test('parseAnthropicResponse extracts text and tool calls', () => {
  const parsed = parseAnthropicResponse({
    stop_reason: 'tool_use',
    content: [{ type: 'text', text: 'checking' }, { type: 'tool_use', id: 't1', name: 'need_to_set_list', input: {} }],
    usage: { input_tokens: 5, output_tokens: 2 },
    model: 'm',
  })
  assert.equal(parsed.text, 'checking')
  assert.equal(parsed.toolCalls.length, 1)
  assert.equal(parsed.usage.inputTokens, 5)
})

test('agent loop executes tools and returns a final answer', async () => {
  const registry = createToolRegistry()
  let listCalls = 0
  const ctx = { listTasks: async () => { listCalls++; return { source: 'need-to-set', tasks: [{ id: 't1', matterName: 'Smith' }] } } }
  const responses = [
    jsonResponse({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'u1', name: 'need_to_set_list', input: {} }], usage: { input_tokens: 10, output_tokens: 5 }, model: 'anthropic/claude-sonnet-5.5' }),
    jsonResponse({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'You have one task for Smith.' }], usage: { input_tokens: 20, output_tokens: 8 }, model: 'anthropic/claude-sonnet-5.5' }),
  ]
  let i = 0
  const fetchImpl = async () => responses[i++]
  const result = await runAgentLoop({ message: 'What matters need attention?', snapshot: [], registry, ctx, fetchImpl, config: { env: { AI_GATEWAY_API_KEY: 'k', AI_ZERO_DATA_RETENTION: 'true' } } })
  assert.equal(listCalls, 1)
  assert.match(result.text, /Smith/)
  assert.equal(result.steps.length, 2)
  assert.equal(result.provider, 'anthropic')
  assert.equal(result.usage.requests, 2)
})

test('agent loop de-duplicates repeated tool calls within a run', async () => {
  const registry = createToolRegistry()
  let listCalls = 0
  const ctx = { listTasks: async () => { listCalls++; return { tasks: [] } } }
  const responses = [
    jsonResponse({ stop_reason: 'tool_use', content: [
      { type: 'tool_use', id: 'u1', name: 'need_to_set_list', input: {} },
      { type: 'tool_use', id: 'u2', name: 'need_to_set_list', input: {} },
    ], usage: { input_tokens: 10, output_tokens: 5 }, model: 'anthropic/claude-sonnet-5.5' }),
    jsonResponse({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'done' }], usage: { input_tokens: 5, output_tokens: 2 }, model: 'anthropic/claude-sonnet-5.5' }),
  ]
  let i = 0
  const fetchImpl = async () => responses[i++]
  await runAgentLoop({ message: 'list', snapshot: [], registry, ctx, fetchImpl, config: { env: { AI_GATEWAY_API_KEY: 'k', AI_ZERO_DATA_RETENTION: 'true' } } })
  assert.equal(listCalls, 1)
})

test('agent loop fails fast on provider confidentiality rejection', async () => {
  const registry = createToolRegistry()
  await assert.rejects(
    runAgentLoop({ message: 'hi', snapshot: [], registry, ctx: {}, fetchImpl: async () => jsonResponse({}), config: { model: 'openai/gpt-4o', env: { AI_GATEWAY_API_KEY: 'k', AI_ZERO_DATA_RETENTION: 'true' } } }),
    /not been approved/
  )
})

test('agent loop requires a configured provider', async () => {
  const registry = createToolRegistry()
  await assert.rejects(runAgentLoop({ message: 'hi', snapshot: [], registry, ctx: {}, fetchImpl: async () => jsonResponse({}), config: { env: {} } }), /not configured/)
})

test('buildInitialMessages bounds history and appends snapshot', () => {
  const messages = buildInitialMessages({ message: 'hello', history: [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }], snapshot: [{ id: '1' }] })
  assert.equal(messages.length, 3)
  assert.match(messages[2].content, /hello/)
  assert.match(messages[2].content, /"id":"1"/)
})

test('synthetic data mode returns placeholders (no real snapshot data)', () => {
  const sanitized = sanitizeSnapshotForSynthetic()
  assert.equal(sanitized.length, 2)
  assert.match(sanitized[0].matterName, /synthetic/)
  assert.match(sanitized[1].matterName, /synthetic/)
})

test('redactSensitive strips emails, phones, case numbers, and long text', () => {
  const out = redactSensitive({ to: 'client@example.com', phone: '555-123-4567', cause: '12345-DR', body: 'x'.repeat(300) })
  assert.equal(out.to, '[redacted email]')
  assert.equal(out.phone, '[redacted phone]')
  assert.equal(out.cause, '[redacted case #]')
  assert.match(out.body, /truncated/)
})

test('resolveConfig defaults to synthetic data mode; live only when opted in', () => {
  assert.equal(resolveConfig({ env: {} }).dataMode, 'synthetic')
  assert.equal(resolveConfig({ env: { PARALEGAL_DATA_MODE: 'live' } }).dataMode, 'live')
  assert.equal(resolveConfig({ env: { PARALEGAL_DATA_MODE: 'LIVE' } }).dataMode, 'live')
})


test('describeConfig returns a secret-free summary', () => {
  const desc = describeConfig({ env: { AI_GATEWAY_API_KEY: 'SECRET', AI_ZERO_DATA_RETENTION: 'true', PARALEGAL_MODEL: 'anthropic/claude-sonnet-5.5' } })
  assert.equal(desc.gatewayConfigured, true)
  assert.equal(desc.model, 'anthropic/claude-sonnet-5.5')
  assert.equal(desc.zeroDataRetention, true)
  assert.equal(desc.confidentialityApproved, true)
  assert.ok(!JSON.stringify(desc).includes('SECRET'))
})

test('resolveAuth resolves gateway, OIDC, direct, and none modes', async () => {
  const key = await resolveAuth({ gatewayApiKey: 'k', directKey: '' })
  assert.equal(key.mode, 'gateway_api_key')
  assert.equal(key.token, 'k')

  // Direct fallback is allowed only without zero-data-retention.
  const direct = await resolveAuth({ gatewayApiKey: '', directKey: 'dk', zeroRetention: false })
  assert.equal(direct.mode, 'direct')
  assert.equal(direct.token, 'dk')

  // Direct fallback is blocked when zero-data-retention is required.
  const blocked = await resolveAuth({ gatewayApiKey: '', directKey: 'dk', zeroRetention: true })
  assert.equal(blocked.mode, 'none')
  assert.match(blocked.error, /forbidden/)

  const none = await resolveAuth({ gatewayApiKey: '', directKey: '' })
  assert.equal(none.mode, 'none')
  assert.match(none.error, /not configured/)

  // OIDC: the token is delivered in the x-vercel-oidc-token request header with a
  // VERCEL_OIDC_TOKEN env fallback (via @vercel/oidc), not OIDC_TOKEN_URL. A valid
  // env token resolves to oidc mode.
  const prev = process.env.VERCEL_OIDC_TOKEN
  process.env.VERCEL_OIDC_TOKEN = 'eyJhbGciOiJub25lIn0.eyJleHAiOjk5OTk5OTk5OTl9.c2ln'
  try {
    const oidc = await resolveAuth({ gatewayApiKey: '', directKey: '' })
    assert.equal(oidc.mode, 'oidc')
    assert.equal(oidc.token, process.env.VERCEL_OIDC_TOKEN)
  } finally {
    if (prev === undefined) delete process.env.VERCEL_OIDC_TOKEN
    else process.env.VERCEL_OIDC_TOKEN = prev
  }
})

test('navigation tools are client-side and rejected by the server dispatcher', async () => {
  const { NAVIGATION_TOOL_SCHEMAS, dispatchNavigationTool } = await import('../lib/paralegal/navigationTools.js')
  const names = NAVIGATION_TOOL_SCHEMAS.map((t) => t.function.name)
  assert.deepEqual(names, ['app_get_context', 'app_navigate', 'app_open_matter', 'app_open_client', 'app_select_tab', 'app_search', 'app_apply_filters', 'app_open_new_tab'])
  await assert.rejects(dispatchNavigationTool('app_navigate'), /browser/)
})

test('agent loop pauses on client-side navigation and resumes with results', async () => {
  const registry = createToolRegistry()
  const ctx = { listTasks: async () => ({ tasks: [] }) }
  let responses = [
    jsonResponse({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'n1', name: 'app_navigate', input: { page: 'matters' } }], usage: { input_tokens: 10, output_tokens: 5 }, model: 'anthropic/claude-sonnet-5.5' }),
  ]
  let i = 0
  const config = { env: { AI_GATEWAY_API_KEY: 'k', AI_ZERO_DATA_RETENTION: 'true' } }
  const first = await runAgentLoop({ message: 'Open matters', snapshot: [], registry, ctx, fetchImpl: async () => responses[i++], config })
  assert.equal(first.paused, true)
  assert.equal(first.pendingClientActions.length, 1)
  assert.equal(first.pendingClientActions[0].name, 'app_navigate')
  assert.ok(Array.isArray(first.continuation.messages))
  assert.ok(Array.isArray(first.continuation.executed))

  responses = [
    jsonResponse({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Opened Matters.' }], usage: { input_tokens: 20, output_tokens: 4 }, model: 'anthropic/claude-sonnet-5.5' }),
  ]
  i = 0
  const second = await runAgentLoop({ registry, ctx, resume: first.continuation, clientToolResults: [{ id: 'n1', name: 'app_navigate', result: { ok: true, page: 'matters' } }], fetchImpl: async () => responses[i++], config })
  assert.equal(second.paused, undefined)
  assert.match(second.text, /Opened Matters/)
  assert.equal(second.usage.requests, 2)
})

test('synthetic mode blocks real-record tools at the execution layer', async () => {
  const registry = createToolRegistry()
  let searchCalls = 0
  const ctx = { searchEmail: async () => { searchCalls++; return [{ subject: 'real email' }] } }
  const responses = [
    jsonResponse({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'e1', name: 'email_search', input: {} }], usage: { input_tokens: 5, output_tokens: 2 }, model: 'anthropic/claude-sonnet-5.5' }),
    jsonResponse({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'done' }], usage: { input_tokens: 5, output_tokens: 2 }, model: 'anthropic/claude-sonnet-5.5' }),
  ]
  let i = 0
  const fetchImpl = async () => responses[i++]
  await runAgentLoop({ message: 'search email', snapshot: [], registry, ctx, fetchImpl, config: { env: { AI_GATEWAY_API_KEY: 'k', AI_ZERO_DATA_RETENTION: 'true', PARALEGAL_DATA_MODE: 'synthetic' } } })
  assert.equal(searchCalls, 0)
})

test('syntheticNeedToSetSnapshot uses consistent fixture matter ids', () => {
  const snap = syntheticNeedToSetSnapshot()
  assert.equal(snap.length, 2)
  assert.equal(snap[0].matterId, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')
  assert.equal(snap[1].matterId, 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')
  assert.match(snap[0].matterName, /Alpha/)
  assert.match(snap[1].matterName, /Beta/)
  assert.ok(snap[0].id && snap[1].id && snap[0].id !== snap[1].id)
})

test('safe testing mode allows real-record tools (simulated, not blocked)', async () => {
  const registry = createToolRegistry()
  let searchCalls = 0
  const ctx = { listTasks: async () => ({ source: 'need-to-set', tasks: [] }), searchEmail: async () => { searchCalls++; return [{ subject: 'sim' }] } }
  const responses = [
    jsonResponse({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'e1', name: 'email_search', input: {} }], usage: { input_tokens: 5, output_tokens: 2 }, model: 'anthropic/claude-sonnet-5.5' }),
    jsonResponse({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'done' }], usage: { input_tokens: 5, output_tokens: 2 }, model: 'anthropic/claude-sonnet-5.5' }),
  ]
  let i = 0
  const fetchImpl = async () => responses[i++]
  await runAgentLoop({ message: 'search', snapshot: [], registry, ctx, fetchImpl, config: { env: { SUPABASE_URL: 'https://gcsqcaxmcayhbtacdnmz.supabase.co', AI_GATEWAY_API_KEY: 'k', AI_ZERO_DATA_RETENTION: 'true' } } })
  assert.equal(searchCalls, 1)
})




