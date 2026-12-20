// Live acceptance test against the DEPLOYED Preview using the real Claude model.
// Signs in as the synthetic staff, calls the deployed agent endpoint through the
// authenticated Vercel CLI (`vercel curl`, which bypasses Vercel Auth protection
// without disabling it or sharing a bypass secret), and verifies the resulting
// database records.
import { createClient } from '@supabase/supabase-js'
import { readFileSync, existsSync, writeFileSync } from 'node:fs'
import { execSync } from 'node:child_process'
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
const PREVIEW = 'https://case-controller-4i9tx09xx-benbeveridge83s-projects.vercel.app'

const results = []
function report(name, ok, detail = '') { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`) }

// Authenticated Vercel CLI transport (bypasses Vercel Auth protection).
function vercelCurl(url, { method = 'GET', headers = {}, body = null } = {}) {
  const tmp = path.join(root, '.vercel-curl-body.json')
  if (body != null) writeFileSync(tmp, JSON.stringify(body))
  const headerArgs = Object.entries(headers).map(([k, v]) => `--header "${k}: ${v}"`).join(' ')
  const dataArg = body != null ? `--data @.vercel-curl-body.json` : ''
  const cmd = `npx vercel curl "${url}" -- --request ${method} ${headerArgs} ${dataArg} --silent --show-error`
  try {
    const out = execSync(cmd, { encoding: 'utf8', shell: true, maxBuffer: 1024 * 1024 * 20 })
    return { ok: true, body: out.trim() }
  } catch (e) {
    return { ok: false, body: (e.stdout || e.stderr || String(e)).toString().trim() }
  }
}

// Sign in (real credentials).
const auth = createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, { auth: { persistSession: false } })
const { data: login, error: loginErr } = await auth.auth.signInWithPassword({ email: 'paralegal.test@beveridgelawfirm.com', password })
if (loginErr) { console.log('LOGIN FAILED: ' + loginErr.message); process.exit(1) }
const token = login.session.access_token
const userId = login.user.id
report('synthetic staff login', true, userId)

// Call the deployed agent endpoint with a multi-matter instruction.
const message = 'Confirm the hearing date on Synthetic Alpha Matter (waiting on the court), and follow up with the client for missing documents on Synthetic Beta Matter. Record a separate follow-up for each matter and prepare date-request emails.'
let agentResult = null
let agentError = ''
{
  const res = vercelCurl(`${PREVIEW}/api/paralegal/agent`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: { message, history: [], snapshot: [] },
  })
  if (!res.ok) { agentError = res.body.slice(0, 300) }
  else {
    try { agentResult = JSON.parse(res.body) } catch (e) { agentError = 'invalid JSON: ' + res.body.slice(0, 200) }
  }
}
report('deployed agent endpoint responds', Boolean(agentResult), agentResult ? (agentResult.text || 'ok').slice(0, 80) : agentError)
if (!agentResult) { process.exit(1) }

// Verify the resulting database records.
const tracker = createSupabaseWorkTracker({ url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY })
const assignmentId = agentResult.assignment?.id
if (!assignmentId) { report('assignment persisted', false); process.exit(1) }
report('assignment persisted', true, assignmentId)

const assignment = await tracker.getAssignment(userId, assignmentId)
const items = await tracker.listItems(userId, assignmentId)
const billing = (await tracker.listBillingActivities(userId)).filter((b) => b.assignmentId === assignmentId)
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
