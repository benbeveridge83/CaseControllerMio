import test from 'node:test'
import assert from 'node:assert/strict'
import { mapSnapshotToTasks, revisionFor } from '../lib/paralegal/snapshot.js'
import { createCalendarActions } from '../lib/paralegal/calendarActions.js'
import { createIncoming } from '../lib/paralegal/incoming.js'
import { PARALEGAL_TOOL_SCHEMAS, dispatchParalegalTool } from '../lib/paralegal/tools.js'
import { createEmailActions } from '../lib/paralegal/emailActions.js'
import { createActionHistory } from '../lib/paralegal/actionHistory.js'

test('mapSnapshotToTasks maps fields and computes a stable revision', () => {
  const tasks = mapSnapshotToTasks([{ id: '1', matterId: 'm1', matterName: 'Ellis', stage: 'Check client', currentStep: 'Check client', waitingOn: 'Client', nextAction: 'Check client', latestUpdate: '' }])
  assert.equal(tasks[0].id, '1')
  assert.equal(tasks[0].matterName, 'Ellis')
  assert.equal(tasks[0].revision.length, 32)
  assert.equal(revisionFor({ currentStep: 'a', latestUpdate: 'b' }), revisionFor({ currentStep: 'a', latestUpdate: 'b' }))
  assert.notEqual(revisionFor({ currentStep: 'a' }), revisionFor({ currentStep: 'b' }))
})

function fakeCalendarDb() {
  const rows = []
  return {
    rows,
    from(table) {
      assert.equal(table, 'calendar_events')
      return {
        insert: (r) => { rows.push(...r); return { select: () => ({ single: async () => ({ data: { id: 'e1' }, error: null }) }) } },
        update: () => ({ eq: () => ({ select: () => ({ maybeSingle: async () => ({ data: { id: 'e1' }, error: null }) }) }) }),
        select: () => ({ order: () => ({ order: () => ({ range: async () => ({ data: rows, error: null }) }) }) }),
      }
    },
  }
}

test('calendar create requires title and start_date', async () => {
  const cal = createCalendarActions({ db: fakeCalendarDb() })
  await assert.rejects(cal.create({ title: 'x' }), /start_date/)
})

test('calendar create inserts and list returns rows', async () => {
  const db = fakeCalendarDb()
  const cal = createCalendarActions({ db })
  await cal.create({ title: 'Hearing', start_date: '2026-12-10', matter_id: 'm1' })
  const list = await cal.list()
  assert.equal(list.length, 1)
})

test('incoming suggestNextStep detects proposed dates, confirmation, and conflict', () => {
  const incoming = createIncoming({})
  assert.match(incoming.suggestNextStep({ message: { subject: 'Available dates for hearing' } }), /proposed dates/i)
  assert.match(incoming.suggestNextStep({ message: { subject: 'Confirmed setting' } }), /Confirmation/i)
  assert.match(incoming.suggestNextStep({ message: { subject: 'Conflict on that date' } }), /Conflict/i)
})

test('tool schemas are model-agnostic function definitions', () => {
  const names = PARALEGAL_TOOL_SCHEMAS.map((t) => t.function.name)
  assert.deepEqual(names, ['need_to_set_list', 'need_to_set_detail', 'email_search', 'email_prepare', 'email_send', 'calendar_create', 'calendar_list', 'calendar_update', 'email_reject', 'incoming_read', 'record_follow_up', 'set_reminder', 'due_reminders'])
})

test('dispatchParalegalTool routes to the right adapter', async () => {
  const ctx = {
    listTasks: async () => 'tasks',
    getTask: async () => 'task',
    searchEmail: async () => 'emails',
    prepareEmail: async () => 'review',
    sendEmail: async () => 'sent',
    createCalendarEvent: async () => 'event',
    updateCalendarEvent: async () => 'updated',
  }
  assert.equal(await dispatchParalegalTool('need_to_set_list', {}, ctx), 'tasks')
  assert.equal(await dispatchParalegalTool('email_send', { reviewId: 'r' }, ctx), 'sent')
  await assert.rejects(dispatchParalegalTool('bogus', {}, ctx), /Unknown tool/)
})

test('email prepare uses the controller to produce a review card', async () => {
  const reviews = { save: async () => true, load: async () => null }
  const history = { record: async () => 'a1', complete: async () => true }
  const email = createEmailActions({ reviews, history, tokenStore: null, connection: async () => ({ accessToken: 't' }), graphMail: {} })
  const review = await email.prepareEmail({
    userId: 'u1', taskId: 't1', action: 'draft_follow_up', contacts: { court: ['court@x.com'] },
    tasks: [{ id: 't1', matterId: 'm1', revision: 'r', matterName: 'Ellis', step: 'Request dates', waitingOn: 'Court', nextAction: 'Request dates' }],
  })
  assert.equal(review.state, 'needs_review')
  assert.equal(review.email.to[0], 'court@x.com')
})

test('email send sends the stored review and records history', async () => {
  const reviews = { load: async () => ({ id: 'r1', ownerId: 'u1', taskId: 't1', action: 'draft_follow_up', email: { to: ['court@x.com'], subject: 's', body: 'b' }, task: {}, expiresAt: new Date(Date.now() + 60000).toISOString(), approved: true }) }
  let completed = null
  const history = { record: async () => 'a1', complete: async (id, patch) => { completed = patch } }
  const graphMail = { sendMail: async (args) => { assert.equal(args.message.subject, 's'); return { status: 202 } } }
  const email = createEmailActions({ reviews, history, tokenStore: {}, connection: async () => ({ accessToken: 't' }), graphMail })
  const result = await email.sendEmail({ userId: 'u1', reviewId: 'r1' })
  assert.equal(result.status, 202)
  assert.equal(completed.status, 'completed')
})

test('email send refuses an unapproved draft', async () => {
  const reviews = { load: async () => ({ id: 'r1', ownerId: 'u1', taskId: 't1', action: 'draft_follow_up', email: { to: ['court@x.com'], subject: 's', body: 'b' }, task: {}, expiresAt: new Date(Date.now() + 60000).toISOString(), approved: false }) }
  const history = { record: async () => 'a1', complete: async () => true }
  const graphMail = { sendMail: async () => ({ status: 202 }) }
  const email = createEmailActions({ reviews, history, tokenStore: {}, connection: async () => ({ accessToken: 't' }), graphMail })
  await assert.rejects(email.sendEmail({ userId: 'u1', reviewId: 'r1' }), /not been approved/)
})

test('action history requires service role configuration', () => {
  assert.throws(() => createActionHistory({ url: '', serviceKey: '', env: {} }), /service role/)
})
