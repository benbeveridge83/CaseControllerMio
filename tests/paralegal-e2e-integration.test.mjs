import test from 'node:test'
import assert from 'node:assert/strict'
import { createSupabaseWorkTracker } from '../lib/paralegal/workTracker.js'
import { assertMatterAccess } from '../lib/paralegal/matterAccess.js'
import { isTestingSupabase } from '../src/mioSupabasePublic.js'

// End-to-end integration against the isolated testing branch. Runs only when the
// service role + the testing Supabase URL are present in the environment (e.g. the
// Paralegal Preview). Locally these tests skip so the default `node --test` run
// stays hermetic.
const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || ''
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
const enabled = Boolean(url && serviceKey && isTestingSupabase(url))

// Synthetic fixtures from supabase/testing/03_staff_and_fixtures.sql.
const STAFF_USER_ID = '00000000-0000-0000-0000-000000000001'
const ALPHA_MATTER = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'

test('integration: isolated testing DB + service role are configured', { skip: !enabled }, () => {
  assert.ok(isTestingSupabase(url))
  assert.ok(serviceKey.length > 0)
})

test('integration: matter authorization verifies the user, not just existence', { skip: !enabled }, async () => {
  const db = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: ALPHA_MATTER }, error: null }) }) }) }) }
  await assertMatterAccess(db, ALPHA_MATTER, { email: 'ben@beveridgelawfirm.com' })
  await assert.rejects(assertMatterAccess(db, ALPHA_MATTER, { email: 'client@example.com' }), { code: 'MATTER_ACCESS_DENIED' })
})

test('integration: assignment → subtask → billing proposal → approval → entry persists across sessions', { skip: !enabled }, async () => {
  const tracker = createSupabaseWorkTracker({ url, serviceKey })
  const userId = STAFF_USER_ID

  const a = await tracker.createAssignment({ userId, instruction: 'Integration: confirm hearing on Alpha', matterIds: [ALPHA_MATTER] })
  assert.equal(a.status, 'running')
  const item = await tracker.createItem({ userId, assignmentId: a.id, matterId: ALPHA_MATTER, description: 'Confirm hearing — Alpha' })
  assert.equal(item.matterId, ALPHA_MATTER)

  // Follow-up + reminder keep the assignment open.
  const followUp = new Date(Date.now() + 60000).toISOString()
  const open = await tracker.updateAssignment(userId, a.id, { status: 'awaiting', awaiting: 'court response', nextAction: 'confirm hearing date', followUpDate: followUp })
  assert.equal(open.status, 'awaiting')
  assert.equal(open.awaiting, 'court response')

  // Proposed billing → approval → a single idempotent billing entry.
  const b = await tracker.createBillingActivity({ userId, assignmentId: a.id, matterId: ALPHA_MATTER, description: 'Integration billing proposal', aiDurationMs: 120000, suggestedDurationMs: 360000, durationBasis: 'Editable minimum' })
  assert.equal(b.reviewStatus, 'proposed')
  const approved = await tracker.reviewBillingActivity(userId, b.id, { reviewStatus: 'approved', approvedDurationMs: 360000, reviewingUserId: userId })
  assert.equal(approved.reviewStatus, 'approved')
  const entryId = await tracker.postBillingEntry({ userId, activity: approved, rate: 300 })
  assert.equal(entryId, `paralegal:${b.id}`)

  // Persistence: a FRESH client (new "session") re-reads the same rows.
  const fresh = createSupabaseWorkTracker({ url, serviceKey })
  const again = await fresh.getAssignment(userId, a.id)
  assert.equal(again.status, 'awaiting')
  assert.equal(again.awaiting, 'court response')
  assert.equal(again.nextAction, 'confirm hearing date')
  assert.equal(again.followUpDate, followUp)
  const items = await fresh.listItems(userId, a.id)
  assert.ok(items.some((i) => i.matterId === ALPHA_MATTER))
  const activities = await fresh.listBillingActivities(userId)
  assert.ok(activities.some((x) => x.id === b.id && x.reviewStatus === 'approved'))
})
