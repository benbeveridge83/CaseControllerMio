// Live conversational acceptance test against the isolated testing branch.
// Verifies the agent's Need-to-Set tools return the synthetic fixtures, the
// simulated email/inbox/OneDrive/court adapters respond without real accounts,
// calendar writes persist, and the agent loop executes the full tool set in
// safe testing mode with a SIMULATED AI provider (no real LLM call).
import { createClient } from '@supabase/supabase-js'
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { buildAgentContext } from '../lib/paralegal/context.js'
import { runAgentLoop } from '../lib/paralegal/agent.js'
import { defaultToolRegistry } from '../lib/paralegal/registry.js'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
function loadEnv(file) {
  const out = {}
  if (!existsSync(file)) return out
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) { const m = line.match(/^([A-Z0-9_]+)=(.*)$/); if (m) out[m[1]] = m[2].trim() }
  return out
}
const env = { ...process.env, ...loadEnv(path.join(root, '.env.testing')) }
process.env.SUPABASE_URL = env.SUPABASE_URL
process.env.SUPABASE_ANON_KEY = env.SUPABASE_ANON_KEY
process.env.SUPABASE_SERVICE_ROLE_KEY = env.SUPABASE_SERVICE_ROLE_KEY
const password = readFileSync(path.join(root, 'paralegal-testing-install', 'TESTING_PASSWORD.txt'), 'utf8').trim()

const results = []
function report(name, ok, detail = '') { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`) }

// Sign in to get a real firm-staff user + token.
const auth = createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, { auth: { persistSession: false } })
const { data: login, error: loginErr } = await auth.auth.signInWithPassword({ email: 'paralegal.test@beveridgelawfirm.com', password })
if (loginErr) { console.log('LOGIN FAILED: ' + loginErr.message); process.exit(1) }
const user = login.user
const token = login.session.access_token
report('login', true, user.id)

const req = { headers: { authorization: `Bearer ${token}` }, body: {} }
const ctx = buildAgentContext({ user, req, body: { snapshot: [] } })

// 1. Need-to-Set returns the synthetic fixtures (not empty).
const listed = await ctx.listTasks()
report('need_to_set_list returns synthetic tasks', listed.tasks.length === 2, `count=${listed.tasks.length}`)

// 2. Simulated email search + inbox read (no real Outlook).
const emails = await ctx.searchEmail({ query: '' })
report('simulated email search returns a message', Array.isArray(emails) && emails.length >= 1)
const inbox = await ctx.incomingRead({ top: 10 })
report('simulated inbox read returns a reply', inbox && (inbox.byNames?.length >= 1 || inbox.resumed?.length >= 1))

// 2b. Email prepare produces a persisted review card with resolved recipients.
const review = await ctx.prepareEmail({ taskId: 'task-alpha-hearing', action: 'draft_date_request', instruction: 'Request hearing dates' })
report('email prepare produces a review card with a resolved recipient', Boolean(review && review.email && Array.isArray(review.email.to) && review.email.to.length > 0), review?.email?.to?.[0])

// 2c. Email send refuses an unapproved draft (the agent cannot self-approve).
let refused = false
try { await ctx.sendEmail(review.id) } catch (e) { refused = e.code === 'REVIEW_NOT_APPROVED' }
report('email send refuses an unapproved draft (approval gate)', refused)

// 3. OneDrive + court are simulated (no real account).
const drive = await ctx.findMatterFolder({ matterName: 'Synthetic Alpha Matter' })
report('simulated OneDrive access', drive && drive.simulated === true)
const portals = await ctx.listPortals()
report('court portals list (synthetic)', Array.isArray(portals))

// 4. Calendar write persists to the testing DB.
const cal = await ctx.createCalendarEvent({ title: 'Conversational E2E event', start_date: '2026-04-01', matter_id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' })
report('calendar create persists', Boolean(cal && (cal.id || cal.event?.id)), JSON.stringify(cal).slice(0, 80))

// 5. Follow-up recording.
const fu = await ctx.recordFollowUp({ awaiting: 'court response', nextAction: 'confirm hearing date' })
report('record_follow_up', fu && fu.recorded === true)

// 6. The agent loop executes these tools in safe mode (simulated provider).
{
  const responses = [
    { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'c1', name: 'need_to_set_list', input: {} }], usage: { input_tokens: 5, output_tokens: 2 }, model: 'anthropic/claude-sonnet-5.5' },
    { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'c2', name: 'email_search', input: {} }], usage: { input_tokens: 5, output_tokens: 2 }, model: 'anthropic/claude-sonnet-5.5' },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Workflow exercised.' }], usage: { input_tokens: 5, output_tokens: 2 }, model: 'anthropic/claude-sonnet-5.5' },
  ]
  let i = 0
  const loop = await runAgentLoop({
    message: 'list tasks and search email', snapshot: [], registry: defaultToolRegistry, ctx,
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => responses[i++] }),
    config: { env: { SUPABASE_URL: env.SUPABASE_URL, AI_GATEWAY_API_KEY: 'simulated', AI_ZERO_DATA_RETENTION: 'true' } },
  })
  const toolNames = loop.steps.flatMap((s) => s.toolCalls)
  report('agent loop executes need_to_set_list + email_search (not blocked)', toolNames.includes('need_to_set_list') && toolNames.includes('email_search'), toolNames.join(','))
}

const failed = results.filter((r) => !r.ok)
console.log(`\n=== ${results.length - failed.length}/${results.length} conversational checks passed ===`)
if (failed.length) { console.log('Failures:'); for (const f of failed) console.log('  - ' + f.name + (f.detail ? ': ' + f.detail : '')) }
process.exit(failed.length ? 1 : 0)
