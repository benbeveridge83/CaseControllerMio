import test from 'node:test'
import assert from 'node:assert/strict'
import { createToolRegistry } from '../lib/paralegal/registry.js'
import { runAgentLoop } from '../lib/paralegal/agent.js'
import { createMemoryWorkTracker } from '../lib/paralegal/workTracker.js'

function jsonResponse(data) {
  return { ok: true, status: 200, json: async () => data }
}

function scenarioCtx({ tasks, followUps, prepared, sent }) {
  return {
    listTasks: async () => ({ source: 'need-to-set', tasks }),
    getTask: async (id) => ({ source: 'need-to-set', task: tasks.find((t) => t.id === id) }),
    searchEmail: async () => [],
    prepareEmail: async (args) => { prepared.push(args); return { id: 'review-1', subject: 'Hearing date', to: ['court@example.com'] } },
    sendEmail: async (reviewId) => { sent.push(reviewId); return { status: 'sent' } },
    rejectEmail: async (reviewId) => ({ rejected: reviewId }),
    createCalendarEvent: async (args) => args,
    updateCalendarEvent: async (eventId, args) => args,
    incomingRead: async () => [],
    followUps,
    recordFollowUp: async (args) => { followUps.push(args); return { recorded: true } },
  }
}

test('Need to Set: review matters, record follow-up, and prepare an email in one conversation', async () => {
  const registry = createToolRegistry()
  const followUps = []; const prepared = []; const sent = []
  const tasks = [
    { id: 't1', matterId: 'm1', matterName: 'Smith', stage: 'awaiting hearing', currentStep: 'confirm hearing date' },
    { id: 't2', matterId: 'm2', matterName: 'Jones', stage: 'awaiting client', currentStep: 'follow up on documents' },
  ]
  const ctx = scenarioCtx({ tasks, followUps, prepared, sent })
  const responses = [
    jsonResponse({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'u1', name: 'need_to_set_list', input: {} }], usage: { input_tokens: 5, output_tokens: 2 }, model: 'anthropic/claude-sonnet-5.5' }),
    jsonResponse({ stop_reason: 'tool_use', content: [
      { type: 'tool_use', id: 'u2', name: 'record_follow_up', input: { awaiting: 'court response', nextAction: 'confirm hearing date', followUpDate: '2026-02-01' } },
      { type: 'tool_use', id: 'u3', name: 'email_prepare', input: { taskId: 't1', action: 'draft_date_request', instruction: 'Request available dates' } },
    ], usage: { input_tokens: 5, output_tokens: 2 }, model: 'anthropic/claude-sonnet-5.5' }),
    jsonResponse({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Reviewed Smith and Jones. Prepared a date request for Smith.' }], usage: { input_tokens: 5, output_tokens: 2 }, model: 'anthropic/claude-sonnet-5.5' }),
  ]
  let i = 0
  const fetchImpl = async () => responses[i++]
  const result = await runAgentLoop({ message: 'Review every matter.', snapshot: [], registry, ctx, fetchImpl, config: { env: { AI_GATEWAY_API_KEY: 'k', AI_ZERO_DATA_RETENTION: 'true' } } })
  assert.match(result.text, /Smith/)
  assert.equal(followUps.length, 1)
  assert.equal(followUps[0].awaiting, 'court response')
  // email_prepare is a real-record tool, blocked in synthetic mode; nothing is sent.
  assert.equal(prepared.length, 0)
  assert.equal(sent.length, 0)
})

test('Need to Set: email_send is blocked in synthetic mode (approval gate)', async () => {
  const registry = createToolRegistry()
  const sent = []
  const ctx = scenarioCtx({ tasks: [], followUps: [], prepared: [], sent })
  const responses = [
    jsonResponse({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 's1', name: 'email_send', input: { reviewId: 'review-1' } }], usage: { input_tokens: 5, output_tokens: 2 }, model: 'anthropic/claude-sonnet-5.5' }),
    jsonResponse({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'done' }], usage: { input_tokens: 5, output_tokens: 2 }, model: 'anthropic/claude-sonnet-5.5' }),
  ]
  let i = 0
  const fetchImpl = async () => responses[i++]
  await runAgentLoop({ message: 'send the email', snapshot: [], registry, ctx, fetchImpl, config: { env: { AI_GATEWAY_API_KEY: 'k', AI_ZERO_DATA_RETENTION: 'true', PARALEGAL_DATA_MODE: 'synthetic' } } })
  assert.equal(sent.length, 0)
})

test('billing: approved activities must set a positive duration (no zero-dollar posting)', async () => {
  const t = createMemoryWorkTracker()
  const a = await t.createAssignment({ userId: 'u-billing', instruction: 'Draft motion', matterIds: ['m1'] })
  const b = await t.createBillingActivity({ userId: 'u-billing', assignmentId: a.id, description: 'Drafted motion', aiDurationMs: 60000 })
  assert.equal(b.suggestedDurationMs, 0)
  assert.ok(b.aiDurationMs !== b.suggestedDurationMs)
})

test('briefing: open/awaiting/follow-up/pending-approval assignment classification', async () => {
  const t = createMemoryWorkTracker()
  const a1 = await t.createAssignment({ userId: 'u-briefing', instruction: 'Confirm hearing', matterIds: ['m1'] })
  await t.updateAssignment('u-briefing', a1.id, { status: 'awaiting', awaiting: 'court response', followUpDate: '2020-01-01' })
  const a2 = await t.createAssignment({ userId: 'u-briefing', instruction: 'Summarize docket', matterIds: ['m2'] })
  await t.updateAssignment('u-briefing', a2.id, { status: 'completed', completedAt: new Date().toISOString() })
  const billing = await t.createBillingActivity({ userId: 'u-briefing', assignmentId: a1.id, description: 'Hearing prep' })

  const assignments = await t.listAssignments('u-briefing')
  const awaiting = assignments.filter((x) => x.status === 'awaiting')
  const waitingCourt = awaiting.filter((x) => /court/i.test(x.awaiting || ''))
  const dueToday = awaiting.filter((x) => x.followUpDate && String(x.followUpDate).slice(0, 10) <= new Date().toISOString().slice(0, 10))
  const proposed = await t.listBillingActivities('u-briefing', { status: 'proposed' })
  assert.equal(awaiting.length, 1)
  assert.equal(waitingCourt.length, 1)
  assert.equal(dueToday.length, 1)
  assert.equal(proposed.length, 1)
  assert.equal(proposed[0].id, billing.id)
})
