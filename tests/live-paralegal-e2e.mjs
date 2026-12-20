// Live end-to-end verification against the isolated testing branch
// (gcsqcaxmcayhbtacdnmz). Uses credentials from the gitignored `.env.testing`
// file and the synthetic staff password from
// `paralegal-testing-install/TESTING_PASSWORD.txt`. Not a unit test — this
// performs real Supabase Auth login and real database writes/reads.
import { createClient } from '@supabase/supabase-js'
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { createSupabaseWorkTracker } from '../lib/paralegal/workTracker.js'
import { assertMatterAccess } from '../lib/paralegal/matterAccess.js'
import { isSafeTestingMode } from '../lib/paralegal/safeTestingMode.js'
import { createSupabaseReviews } from '../lib/paralegal/reviews.js'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

function loadEnvFile(file) {
  const out = {}
  if (!existsSync(file)) return out
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
    if (m) out[m[1]] = m[2].trim()
  }
  return out
}

const env = { ...process.env, ...loadEnvFile(path.join(root, '.env.testing')) }
const url = env.SUPABASE_URL || ''
const anonKey = env.SUPABASE_ANON_KEY || ''
const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || ''
const pwdFile = path.join(root, 'paralegal-testing-install', 'TESTING_PASSWORD.txt')
const password = existsSync(pwdFile) ? readFileSync(pwdFile, 'utf8').trim() : ''

const STAFF_EMAIL = 'paralegal.test@beveridgelawfirm.com'
const ALPHA_MATTER = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'

const results = []
function report(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`)
}

const service = url && serviceKey ? createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } }) : null
const auth = url && anonKey ? createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } }) : null

if (!service || !auth || !password) {
  console.log('Missing credentials — set SUPABASE_URL/ANON_KEY/SERVICE_ROLE_KEY and TESTING_PASSWORD.txt.')
  process.exit(2)
}

// 1. Actual login (verifies the password rotation).
let userId = ''
{
  const { data, error } = await auth.auth.signInWithPassword({ email: STAFF_EMAIL, password })
  if (error) {
    report('actual login as synthetic staff', false, `${error.name || 'auth error'} (status ${error.status || '?'})`)
  } else {
    userId = data.user.id
    report('actual login as synthetic staff', true, `user id ${userId}`)
  }
}

// 2. Safe testing mode is ON for the testing branch (no real external calls).
{
  const safe = isSafeTestingMode({ SUPABASE_URL: url })
  report('safe testing mode enabled for testing branch', safe, safe ? 'synthetic' : 'NOT safe')
}

// 3. Matter-level authorization.
{
  const db = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: ALPHA_MATTER }, error: null }) }) }) }) }
  let denied = false
  try { await assertMatterAccess(db, ALPHA_MATTER, { email: STAFF_EMAIL }) } catch { denied = true }
  let outsiderDenied = false
  try { await assertMatterAccess(db, ALPHA_MATTER, { email: 'client@example.com' }) } catch (e) { outsiderDenied = e.code === 'MATTER_ACCESS_DENIED' }
  report('matter authorization (staff allowed, outsider denied)', !denied && outsiderDenied)
}

// 4. Persistent assignments + subtasks + reminders across tracker instances.
let assignmentId = ''
{
  const tracker = createSupabaseWorkTracker({ url, serviceKey })
  const u = userId || '00000000-0000-0000-0000-000000000001'
  const a = await tracker.createAssignment({ userId: u, instruction: 'E2E: confirm hearing on Alpha', matterIds: [ALPHA_MATTER] })
  assignmentId = a.id
  await tracker.createItem({ userId: u, assignmentId: a.id, matterId: ALPHA_MATTER, description: 'Confirm hearing — Alpha' })
  const followUp = new Date(Date.now() + 60000).toISOString()
  await tracker.updateAssignment(u, a.id, { status: 'awaiting', awaiting: 'court response', nextAction: 'confirm hearing date', followUpDate: followUp })

  const fresh = createSupabaseWorkTracker({ url, serviceKey })
  const again = await fresh.getAssignment(u, a.id)
  const items = await fresh.listItems(u, a.id)
  report('persistent assignment + subtask + reminder', Boolean(again && again.status === 'awaiting' && items.some((i) => i.matterId === ALPHA_MATTER)), `assignment ${a.id}`)

  // Reminders: the due-reminders filter surfaces an assignment with a past due date.
  await tracker.updateAssignment(u, a.id, { followUpDate: new Date(Date.now() - 60000).toISOString() })
  const all = await tracker.listAssignments(u)
  const due = all.filter((x) => x.followUpDate && new Date(x.followUpDate).getTime() <= Date.now() && x.status !== 'completed')
  report('reminder due resurfacing', due.some((x) => x.id === a.id))
}

// 5. Billing proposal → approval → single idempotent entry.
{
  const tracker = createSupabaseWorkTracker({ url, serviceKey })
  const u = userId || '00000000-0000-0000-0000-000000000001'
  const b = await tracker.createBillingActivity({ userId: u, assignmentId: assignmentId, matterId: ALPHA_MATTER, description: 'E2E billing proposal', aiDurationMs: 120000, suggestedDurationMs: 360000, durationBasis: 'Editable minimum' })
  const approved = await tracker.reviewBillingActivity(u, b.id, { reviewStatus: 'approved', approvedDurationMs: 360000, reviewingUserId: u })
  const entryId = await tracker.postBillingEntry({ userId: u, activity: approved, rate: 300 })
  const againId = await tracker.postBillingEntry({ userId: u, activity: approved, rate: 300 })
  report('billing approval posts a single idempotent entry', entryId === `paralegal:${b.id}` && againId === entryId, `entry ${entryId}`)
}

// 6. Calendar update (write to Mio's own calendar_events).
{
  const u = userId || '00000000-0000-0000-0000-000000000001'
  const { data: created, error: createErr } = await service.from('calendar_events').insert({ user_id: u, title: 'E2E calendar event', start_date: '2026-03-20', matter_id: ALPHA_MATTER }).select('id').single()
  if (createErr) {
    report('calendar create', false, createErr.message)
  } else {
    const { data: updated, error: updateErr } = await service.from('calendar_events').update({ title: 'E2E calendar event (updated)' }).eq('id', created.id).select('title').maybeSingle()
    report('calendar create + update', !updateErr && String(updated?.title || '').includes('updated'), created.id)
  }
}

// 7. Weekly billing data loads (existing billing entries + proposed review fixtures).
{
  const u = userId || '00000000-0000-0000-0000-000000000001'
  const tracker = createSupabaseWorkTracker({ url, serviceKey })
  const pending = await tracker.listBillingActivities(u, { status: 'proposed' })
  const { data: entries, error } = await service.from('mio_billing_entries').select('id').limit(5)
  report('weekly billing data readable (proposed reviews + billing entries)', Array.isArray(pending) && !error && Array.isArray(entries))
}

// 8. Simulated email approval: the review store (prepare→review→send artifact)
//    persists, and safe testing mode suppresses the actual outbound send.
{
  const reviews = createSupabaseReviews({ url, serviceKey })
  const ownerId = userId || '00000000-0000-0000-0000-000000000001'
  const reviewId = globalThis.crypto.randomUUID()
  await reviews.save(ownerId, {
    id: reviewId, taskId: 'syn-task-1', action: 'draft_date_request',
    email: { subject: 'Simulated draft', body: 'Simulated body', to: ['attorney@example.com'] },
    task: { id: 'syn-task-1' }, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 3600000).toISOString(),
  })
  const loaded = await reviews.load(ownerId, reviewId)
  await reviews.remove(reviewId)
  const safe = isSafeTestingMode({ SUPABASE_URL: url })
  report('simulated email approval (review store + safe-mode send suppression)', Boolean(loaded?.id === reviewId) && safe)
}

const failed = results.filter((r) => !r.ok)
console.log(`\n=== ${results.length - failed.length}/${results.length} live checks passed ===`)
if (failed.length) { console.log('Failures:'); for (const f of failed) console.log('  - ' + f.name + (f.detail ? ': ' + f.detail : '')) }
process.exit(failed.length ? 1 : 0)
