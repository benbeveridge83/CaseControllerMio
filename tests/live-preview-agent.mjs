// Live acceptance test against the DEPLOYED Preview using the real Claude model.
// Signs in as the synthetic staff, calls the deployed agent endpoint, and
// verifies the resulting database records (assignment, matter-specific subtasks,
// follow-ups, and billing proposals).
import { createClient } from '@supabase/supabase-js'
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { createSupabaseWorkTracker } from '../lib/paralegal/workTracker.js'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
function loadEnv(file) {
  const out = {}
  if (!existsSync(file)) return out
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) { const m = line.match(/^([A-Z0-9_]+)=(.*)$/); if (m) out[m[1]] = m[2].trim() }
  return out
}
const env = { ...process.env, ...loadEnv(path.join(root, '.env.testing')) }
const password = readFileSync(path.join(root, 'paralegal-testing-install', 'TESTING_PASSWORD.txt'), 'utf8').trim()
const PREVIEW = 'https://case-controller-jankyceir-benbeveridge83s-projects.vercel.app'

const results = []
function report(name, ok, detail = '') { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`) }

// Sign in (real credentials).
const auth = createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, { auth: { persistSession: false } })
const { data: login, error: loginErr } = await auth.auth.signInWithPassword({ email: 'paralegal.test@beveridgelawfirm.com', password })
if (loginErr) { console.log('LOGIN FAILED: ' + loginErr.message); process.exit(1) }
const token = login.session.access_token
const userId = login.user.id
report('synthetic staff login', true, userId)

// Call the deployed agent endpoint with a multi-matter instruction.
const message = 'Confirm the hearing date on Synthetic Alpha Matter (waiting on the court), and follow up with the client for missing documents on Synthetic Beta Matter. Record a follow-up for each matter and prepare date-request emails.'
let agentResult = null
let agentError = ''
try {
  const res = await fetch(`${PREVIEW}/api/paralegal/agent`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, history: [], snapshot: [] }),
  })
  const text = await res.text()
  agentResult = res.ok ? JSON.parse(text) : null
  if (!res.ok) agentError = `${res.status}: ${text.slice(0, 300)}`
} catch (e) { agentError = e.message }
report('deployed agent endpoint responds', Boolean(agentResult), agentResult ? agentResult.text?.slice(0, 80) : agentError)
if (!agentResult) { process.exit(1) }

// Verify the resulting database records.
const tracker = createSupabaseWorkTracker({ url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY })
const assignmentId = agentResult.assignment?.id
if (!assignmentId) { report('assignment persisted', false); process.exit(1) }
report('assignment persisted', true, assignmentId)

const assignment = await tracker.getAssignment(userId, assignmentId)
const items = await tracker.listItems(userId, assignmentId)
const billing = await tracker.listBillingActivities(userId, { matterId: '' }).then((rows) => rows.filter((b) => b.assignmentId === assignmentId))
report('matter-specific subtasks created', items.length >= 2, `child_items=${items.length}`)
report('assignment carries multiple matter-scoped follow-ups', Array.isArray(assignment.followUps) && assignment.followUps.length >= 2, `follow_ups=${assignment.followUps?.length}`)
report('matter-scoped billing proposals (one per matter)', billing.length >= 2, `billing=${billing.length}`)
const distinctBillingDescriptions = new Set(billing.map((b) => b.description)).size
report('billing descriptions are matter-specific (not duplicates)', distinctBillingDescriptions >= 2, `distinct=${distinctBillingDescriptions}`)
const distinctFollowUpMatters = new Set((assignment.followUps || []).map((f) => f.matterId)).size
report('follow-ups are matter-associated', distinctFollowUpMatters >= 2, `matters=${distinctFollowUpMatters}`)

const failed = results.filter((r) => !r.ok)
console.log(`\n=== ${results.length - failed.length}/${results.length} preview checks passed ===`)
if (failed.length) { console.log('Failures:'); for (const f of failed) console.log('  - ' + f.name + (f.detail ? ': ' + f.detail : '')) }
process.exit(failed.length ? 1 : 0)
