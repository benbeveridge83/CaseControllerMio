import test from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryWorkTracker, createSupabaseWorkTracker, matchIncomingResponse, resolveIncomingResponse } from '../lib/paralegal/workTracker.js'
import { isTestingSupabase, TESTING_SUPABASE_REF } from '../src/mioSupabasePublic.js'

function fakeDb() {
  const tables = {
    mio_paralegal_assignments: new Map(),
    mio_paralegal_assignment_items: new Map(),
    mio_paralegal_billing_activities: new Map(),
  }
  return {
    from(table) {
      const store = tables[table]
      const self = {
        insert(row) {
          const rec = { ...row, id: row.id || `${table}-${Math.random()}` }
          store.set(rec.id, rec)
          return { select: () => ({ single: async () => ({ data: rec, error: null }) }) }
        },
        update(row) {
          return { eq: () => self, select: () => ({ maybeSingle: async () => ({ data: row, error: null }) }) }
        },
        select() { return self },
        eq() { return self },
        order() { return self },
        limit() { return self },
        maybeSingle: async () => ({ data: null, error: null }),
        single: async () => ({ data: null, error: null }),
      }
      return self
    },
  }
}

test('memory work tracker: assignment lifecycle and matter subtasks', async () => {
  const t = createMemoryWorkTracker()
  const a = await t.createAssignment({ userId: 'u1', instruction: 'Draft and file the answer', matterIds: ['m1', 'm2'] })
  assert.equal(a.status, 'running')
  assert.deepEqual(a.matterIds, ['m1', 'm2'])

  const i1 = await t.createItem({ userId: 'u1', assignmentId: a.id, matterId: 'm1', description: 'Draft answer — m1' })
  const i2 = await t.createItem({ userId: 'u1', assignmentId: a.id, matterId: 'm2', description: 'Draft answer — m2' })
  assert.equal(i1.matterId, 'm1')
  const items = await t.listItems('u1', a.id)
  assert.equal(items.length, 2)

  const done = await t.updateAssignment('u1', a.id, { status: 'completed', completionSummary: 'Answer drafted.', completedAt: new Date().toISOString() })
  assert.equal(done.status, 'completed')
  assert.equal(done.completionSummary, 'Answer drafted.')
  assert.ok(await t.getAssignment('u1', a.id))
  assert.equal(await t.getAssignment('u2', a.id), null)
})

test('memory work tracker: proposed billing activity → approval flow', async () => {
  const t = createMemoryWorkTracker()
  const a = await t.createAssignment({ userId: 'u1', instruction: 'Summarize the docket', matterIds: ['m1'] })
  const b = await t.createBillingActivity({ userId: 'u1', assignmentId: a.id, matterId: 'm1', description: 'Summarized docket for m1', aiDurationMs: 120000, suggestedDurationMs: 360000, durationBasis: '0.1h minimum', classification: 'paralegal_agent' })
  assert.equal(b.reviewStatus, 'proposed')
  assert.equal(b.approvedDurationMs, null)

  const pending = await t.listBillingActivities('u1', { status: 'proposed' })
  assert.equal(pending.length, 1)

  const approved = await t.reviewBillingActivity('u1', b.id, { reviewStatus: 'approved', approvedDurationMs: 360000, billingEntryId: 'billing_entry:xyz' })
  assert.equal(approved.reviewStatus, 'approved')
  assert.equal(approved.approvedDurationMs, 360000)
  assert.equal(approved.billingEntryId, 'billing_entry:xyz')

  // Rejected / nonbillable paths
  const b2 = await t.createBillingActivity({ userId: 'u1', description: 'Non-billable internal note', aiDurationMs: 1000 })
  const rejected = await t.reviewBillingActivity('u1', b2.id, { reviewStatus: 'rejected' })
  assert.equal(rejected.reviewStatus, 'rejected')
})

test('memory work tracker: follow-up fields keep an assignment open', async () => {
  const t = createMemoryWorkTracker()
  const a = await t.createAssignment({ userId: 'u1', instruction: 'Confirm the hearing', matterIds: ['m1'] })
  const open = await t.updateAssignment('u1', a.id, { status: 'awaiting', awaiting: 'court response', nextAction: 'confirm hearing date', followUpDate: '2026-02-01' })
  assert.equal(open.status, 'awaiting')
  assert.equal(open.awaiting, 'court response')
  assert.equal(open.nextAction, 'confirm hearing date')
  assert.equal(open.followUpDate, '2026-02-01')
})

test('memory work tracker: postBillingEntry is idempotent and returns a deterministic id', async () => {
  const t = createMemoryWorkTracker()
  const a = await t.createAssignment({ userId: 'u1', instruction: 'Summarize', matterIds: [] })
  const b = await t.createBillingActivity({ userId: 'u1', assignmentId: a.id, description: 'Summary' })
  const approved = { ...b, approvedDurationMs: 3600000 }
  const id1 = await t.postBillingEntry({ activity: approved, rate: 300 })
  assert.equal(id1, `paralegal:${b.id}`)
  const id2 = await t.postBillingEntry({ activity: { ...approved, billingEntryId: 'already-posted' }, rate: 300 })
  assert.equal(id2, 'already-posted')
})

test('memory work tracker: billing suggestion is editable and not derived from AI time', async () => {
  const t = createMemoryWorkTracker()
  const b = await t.createBillingActivity({ userId: 'u1', description: 'Drafted motion', aiDurationMs: 420000, suggestedDurationMs: 360000, durationBasis: 'Editable minimum', suggestionBasis: 'Drafted motion' })
  assert.equal(b.aiDurationMs, 420000)
  assert.equal(b.suggestedDurationMs, 360000)
  assert.notEqual(b.suggestedDurationMs, b.aiDurationMs)
})

test('work tracker stores multiple matter-specific follow-ups', async () => {
  const t = createMemoryWorkTracker()
  const a = await t.createAssignment({ userId: 'u-followups', instruction: 'Confirm hearings', matterIds: ['m1', 'm2'] })
  const followUps = [
    { matterId: 'm1', awaiting: 'court response', nextAction: 'confirm hearing date', followUpDate: '2026-04-01' },
    { matterId: 'm2', awaiting: 'client documents', nextAction: 'follow up for documents', followUpDate: '2026-04-02' },
  ]
  await t.updateAssignment('u-followups', a.id, { status: 'awaiting', followUps })
  const again = await t.getAssignment('u-followups', a.id)
  assert.equal(again.followUps.length, 2)
  assert.equal(again.followUps[0].matterId, 'm1')
  assert.equal(again.followUps[1].matterId, 'm2')
  assert.notEqual(again.followUps[0].awaiting, again.followUps[1].awaiting)
  assert.notEqual(again.followUps[0].nextAction, again.followUps[1].nextAction)
})

test('memory work tracker: data persists across tracker instances (session boundary)', async () => {
  // createMemoryWorkTracker shares a module-level store, so a fresh tracker
  // instance models re-opening the app in a new session and re-reading the same
  // rows. Exercises the assignment/reminder/follow-up persistence path.
  const t1 = createMemoryWorkTracker()
  const a = await t1.createAssignment({ userId: 'u-persist', instruction: 'Confirm hearing', matterIds: ['m1'] })
  await t1.createItem({ userId: 'u-persist', assignmentId: a.id, matterId: 'm1', description: 'Confirm hearing — m1' })
  const b = await t1.createBillingActivity({ userId: 'u-persist', assignmentId: a.id, matterId: 'm1', description: 'Prep', aiDurationMs: 1000 })
  await t1.updateAssignment('u-persist', a.id, { status: 'awaiting', awaiting: 'court response', nextAction: 'confirm hearing date', followUpDate: '2026-02-01' })

  const t2 = createMemoryWorkTracker()
  const again = await t2.getAssignment('u-persist', a.id)
  assert.equal(again.status, 'awaiting')
  assert.equal(again.awaiting, 'court response')
  assert.equal(again.nextAction, 'confirm hearing date')
  assert.equal(again.followUpDate, '2026-02-01')
  assert.equal((await t2.listItems('u-persist', a.id)).length, 1)
  assert.equal((await t2.listBillingActivities('u-persist', { status: 'proposed' })).some((x) => x.id === b.id), true)
})

test('supabase work tracker: requires a service role', () => {
  assert.throws(() => createSupabaseWorkTracker({ url: '', serviceKey: '' }), /not configured/)
})

test('supabase work tracker: maps inserted relational fields', async () => {
  const db = fakeDb()
  const t = createSupabaseWorkTracker({ url: 'u', serviceKey: 'k', supabase: db })
  const a = await t.createAssignment({ userId: 'u1', instruction: 'x', matterIds: ['m1'] })
  assert.ok(a.id)
  assert.equal(a.instruction, 'x')
  assert.deepEqual(a.matterIds, ['m1'])
})

test('resolveIncomingResponse decides resume + next action', () => {
  const awaiting = [{ id: 'a1', status: 'awaiting', matterIds: ['m1'], awaiting: 'court response', nextAction: 'confirm hearing date' }]
  const r = resolveIncomingResponse(awaiting, { matterId: 'm1', subject: 'Order received' })
  assert.equal(r.resume, true)
  assert.equal(r.assignment.id, 'a1')
  assert.equal(r.nextAction, 'confirm hearing date')
  assert.equal(resolveIncomingResponse(awaiting, { subject: 'unrelated' }).resume, false)
})

test('associateIncoming resumes a matched awaiting assignment', async () => {
  const t = createMemoryWorkTracker()
  const a = await t.createAssignment({ userId: 'u-assoc', instruction: 'Confirm hearing', matterIds: ['m1'] })
  await t.updateAssignment('u-assoc', a.id, { status: 'awaiting', awaiting: 'court response', nextAction: 'confirm hearing date' })
  const assoc = await t.associateIncoming('u-assoc', [{ matterId: 'm1', subject: 'Order received' }])
  assert.equal(assoc.length, 1)
  assert.equal(assoc[0].nextAction, 'confirm hearing date')
  const updated = await t.getAssignment('u-assoc', a.id)
  assert.equal(updated.status, 'in_progress')
})

test('configurable follow-up reminder is stored and surfaced when due', async () => {
  const t = createMemoryWorkTracker()
  const a = await t.createAssignment({ userId: 'u-rem', instruction: 'Confirm hearing', matterIds: ['m1'] })
  const past = new Date(Date.now() - 60000).toISOString()
  const future = new Date(Date.now() + 60000).toISOString()
  await t.updateAssignment('u-rem', a.id, { followUpDate: past })
  const due = (await t.listAssignments('u-rem')).filter((x) => x.followUpDate && new Date(x.followUpDate).getTime() <= Date.now() && x.status !== 'completed')
  assert.equal(due.length, 1)
  await t.updateAssignment('u-rem', a.id, { followUpDate: future })
  const notDue = (await t.listAssignments('u-rem')).filter((x) => x.followUpDate && new Date(x.followUpDate).getTime() <= Date.now() && x.status !== 'completed')
  assert.equal(notDue.length, 0)
})

test('isTestingSupabase matches the exact hostname and rejects lookalikes', () => {
  assert.equal(isTestingSupabase(`https://${TESTING_SUPABASE_REF}.supabase.co`), true)
  assert.equal(isTestingSupabase(`https://${TESTING_SUPABASE_REF}.supabase.co/rest/v1`), true)
  assert.equal(isTestingSupabase(`https://evil-${TESTING_SUPABASE_REF}.supabase.co`), false)
  assert.equal(isTestingSupabase(`https://${TESTING_SUPABASE_REF}.evil.example`), false)
  assert.equal(isTestingSupabase('https://example.supabase.co'), false)
  assert.equal(isTestingSupabase(''), false)
  assert.equal(isTestingSupabase('not a url'), false)
})

test('matchIncomingResponse associates a court response to an awaiting assignment', () => {
  const awaiting = [
    { id: 'a1', status: 'awaiting', matterIds: ['m1'], awaiting: 'court response' },
    { id: 'a2', status: 'completed', matterIds: ['m2'], awaiting: '' },
  ]
  assert.equal(matchIncomingResponse(awaiting, { matterId: 'm1', subject: 'Re: scheduling' })?.id, 'a1')
  assert.equal(matchIncomingResponse(awaiting, { subject: 'Hearing order received' })?.id, 'a1')
  assert.equal(matchIncomingResponse(awaiting, { subject: 'unrelated' }), null)
  assert.equal(matchIncomingResponse([], { subject: 'x' }), null)
})

test('postBillingEntry requires a positive rate (not merely duration)', async () => {
  const t = createMemoryWorkTracker()
  const a = await t.createAssignment({ userId: 'u-rate', instruction: 'Draft', matterIds: [] })
  const b = await t.createBillingActivity({ userId: 'u-rate', assignmentId: a.id, description: 'Draft' })
  const approved = { ...b, approvedDurationMs: 3600000 }
  await assert.rejects(t.postBillingEntry({ activity: approved, rate: 0 }), /positive billing rate/)
  await assert.rejects(t.postBillingEntry({ activity: { ...approved, approvedDurationMs: 0 }, rate: 300 }), /approved billable duration/)
  const id = await t.postBillingEntry({ activity: approved, rate: 300 })
  assert.equal(id, `paralegal:${b.id}`)
})
