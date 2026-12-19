import test from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryWorkTracker, createSupabaseWorkTracker } from '../lib/paralegal/workTracker.js'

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
