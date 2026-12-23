// Synthetic account and intercepted Supabase responses only; no client records.
// Verifies the dedicated Matter-Dashboard "Tasks" tab, matter filtering, the
// firm-wide Tasks page, the description editor, and default assignment.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { preview } from 'vite'

fs.mkdirSync('test-results', { recursive: true })
const server = await preview({ preview: { host: '127.0.0.1', port: 4173, strictPort: true } })
const browser = await chromium.launch({ headless: true, executablePath: process.env.MIO_TEST_CHROMIUM_PATH || undefined, args: ['--no-sandbox'] })

const id = '00000000-0000-4000-8000-000000000777'
const email = 'ben@beveridgelawfirm.com'
const user = { id, email, email_confirmed_at: new Date().toISOString(), aud: 'authenticated', role: 'authenticated', app_metadata: { provider: 'email' }, user_metadata: {}, identities: [], created_at: new Date().toISOString() }
const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url'), exp = Math.floor(Date.now() / 1000) + 3600
const session = { access_token: `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: id, email, role: 'authenticated', exp, aud: 'authenticated' })}.test-signature`, refresh_token: 'synthetic-test-token', expires_at: exp, expires_in: 3600, token_type: 'bearer', user }

const ben = { id: 'ben-1', email, first_name: 'Ben', last_name: 'Beveridge', is_active: true, page_access: [] }
const jane = { id: 'jane-1', email: 'jane@beveridgelawfirm.com', first_name: 'Jane', last_name: 'Doe', is_active: true, page_access: [] }
const client1 = { id: 'client-1', first_name: 'John', last_name: 'Smith', email: 'john@example.com', phone: '555-0001', address: '1 Main St', city: 'Conroe', state: 'TX', zip: '77301', notes: '', is_active: true }
const client2 = { id: 'client-2', first_name: 'Robert', last_name: 'Roe', email: 'robert@example.com', phone: '555-0002', address: '2 Main St', city: 'Conroe', state: 'TX', zip: '77301', notes: '', is_active: true }
const court = { court_name: 'Test Court', county: 'Montgomery', court_phone: '555-0003', court_address: '1 Court Sq', court_coordinator: 'Coord', court_coordinator_email: 'coord@court.gov', court_coordinator_phone: '555-0004', court_website: '', court_docket: '' }
const matter1 = { id: 'matter-1', name: 'Smith v. Jones', cause_number: '2026-001', client_id: 'client-1', is_active: true, case_status: 'Open', matter_status: 'Active', clients: client1, courts: court }
const matter2 = { id: 'matter-2', name: 'Roe v. Wade', cause_number: '2026-002', client_id: 'client-2', is_active: true, case_status: 'Open', matter_status: 'Active', clients: client2, courts: court }
const matters = [matter1, matter2]
const courts = [court]
const settings = [
  { id: 'sc-1', category: 'task_category', name: 'Filing', is_active: true, sort_order: 1 },
  { id: 'sc-2', category: 'task_subcategory', name: 'Petition', parent_name: 'Filing', is_active: true, sort_order: 1 }
]

let tasks = [
  { id: 'task-1', matter_id: 'matter-1', title: 'Draft petition', description: '<p>Initial instructions</p>', assign_date: '2026-01-05', task_category: 'Filing', task_subcategory: '', status: 'open', is_active: true, created_at: '2026-01-01T00:00:00Z', status_changed_at: '2026-01-01T00:00:00Z', matters: { id: 'matter-1', name: 'Smith v. Jones', clients: client1 } },
  { id: 'task-2', matter_id: 'matter-2', title: 'Review contract', description: '', assign_date: '2026-01-06', task_category: 'Filing', task_subcategory: '', status: 'open', is_active: true, created_at: '2026-01-02T00:00:00Z', status_changed_at: '2026-01-02T00:00:00Z', matters: { id: 'matter-2', name: 'Roe v. Wade', clients: client2 } }
]
let taskAssignments = [
  { id: 'ta-1', task_id: 'task-1', team_member_id: 'ben-1', team_members: ben },
  { id: 'ta-2', task_id: 'task-2', team_member_id: 'jane-1', team_members: jane }
]

const context = await browser.newContext({ viewport: { width: 1440, height: 1050 } })
await context.routeWebSocket(url => !['127.0.0.1', 'localhost'].includes(url.hostname), socket => socket.close())
const page = await context.newPage()
const errors = []
page.on('pageerror', error => errors.push(error.message))
page.on('dialog', async d => { if (['alert', 'beforeunload', 'confirm'].includes(d.type())) await d.accept(); else await d.dismiss() })

await page.route('**/*', async route => {
  const request = route.request(), url = new URL(request.url())
  const respond = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
  const single = request.headers().accept?.includes('vnd.pgrst.object')

  if (['127.0.0.1', 'localhost'].includes(url.hostname)) {
    return url.pathname.startsWith('/api/') ? respond({ ok: true, connected: false, data: [] }) : route.continue()
  }
  if (!url.hostname.endsWith('.supabase.co')) return respond({})
  if (url.pathname.includes('/auth/v1/')) return respond(url.pathname.endsWith('/user') ? user : session)

  const table = url.pathname.split('/').pop()
  if (table === 'team_members') {
    if (url.searchParams.get('email')?.startsWith('ilike.')) return respond(single ? ben : [ben])
    return respond([ben, jane])
  }
  if (table === 'clients') return respond([client1, client2])
  if (table === 'matters') return respond(matters)
  if (table === 'courts') return respond(courts)
  if (table === 'setting_options') return respond(settings)
  if (table === 'calendar_events') return respond([])
  if (table === 'document_ai_tag_rules' || table === 'document_field_definitions' || table === 'document_field_tag_rules') return respond([])
  if (table === 'tasks') {
    if (request.method() === 'POST') {
      const raw = request.postDataJSON()
      const body = Array.isArray(raw) ? raw[0] : raw
      const created = { id: `task-new-${tasks.length + 1}`, created_at: new Date().toISOString(), status_changed_at: new Date().toISOString(), matters: matters.find(m => m.id === body.matter_id), ...body }
      tasks = [...tasks, created]
      return respond(single ? created : [created], 201)
    }
    return respond(tasks)
  }
  if (table === 'task_assignments') {
    if (request.method() === 'POST') {
      const rows = request.postDataJSON()
      taskAssignments = [...taskAssignments, ...rows.map((r, i) => ({ id: `ta-new-${i}`, ...r, team_members: String(r.team_member_id) === String(ben.id) ? ben : jane }))]
      return respond(rows, 201)
    }
    if (request.method() === 'DELETE') {
      const taskId = (url.searchParams.get('task_id') || '').replace(/^eq\./, '')
      if (taskId) taskAssignments = taskAssignments.filter(a => String(a.task_id) !== taskId)
      return respond([])
    }
    return respond(taskAssignments)
  }
  if (table === 'task_comments' || table === 'task_files' || table === 'task_views') return respond([])
  return respond(single ? null : [])
})

await page.addInitScript(session => localStorage.setItem('sb-vnnkxqpyndidnjbrbywz-auth-token', JSON.stringify(session)), session)

let navCounter = 0
async function openHash(hash) {
  navCounter++
  await page.goto(`http://127.0.0.1:4173/?t=${navCounter}${hash}`, { waitUntil: 'domcontentloaded' })
}

try {
  // Firm-wide Tasks page.
  await openHash('#tasks')
  await page.getByRole('heading', { name: 'Tasks', exact: true }).waitFor({ timeout: 45000 })
  await page.getByText('Draft petition', { exact: true }).waitFor()
  assert.ok(await page.getByText('Review contract', { exact: true }).count() > 0, 'firm-wide board shows all tasks')
  assert.ok(await page.getByRole('button', { name: 'Add New' }).count() > 0, 'firm-wide Add New button present')

  // Matter dashboard: dedicated Tasks tab; tasks not under unrelated tabs.
  await openHash('#matter_dashboard:matter-1')
  await page.getByText('Matter Dashboard for Smith v. Jones', { exact: false }).waitFor({ timeout: 45000 })
  assert.ok(await page.getByRole('button', { name: 'Tasks', exact: true }).count() > 0, 'Tasks tab present on matter dashboard')
  assert.equal(await page.getByText('Draft petition', { exact: true }).count(), 0, 'tasks not shown under matter_information tab')
  assert.equal(await page.getByRole('button', { name: 'Add Task', exact: true }).count(), 0, 'matter Add Task button hidden on non-Tasks tab')

  // Click the Tasks tab.
  await page.getByRole('button', { name: 'Tasks', exact: true }).click()
  await page.getByRole('button', { name: 'Add Task', exact: true }).waitFor()
  await page.getByText('Draft petition', { exact: true }).waitFor()
  assert.equal(await page.getByText('Review contract', { exact: true }).count(), 0, 'matter Tasks tab only shows tasks for this matter')

  // Add Task from the matter dashboard: matter + logged-in user pre-selected.
  await page.getByRole('button', { name: 'Add Task', exact: true }).click()
  await page.getByRole('heading', { name: 'Add Task', exact: true }).waitFor()

  // The matter is auto-populated from the dashboard. "Open Matter Info" renders
  // only when a matter is selected (synchronous, no effect race). The saved task
  // appearing in this matter's filtered board below confirms the exact matter.
  await page.getByRole('button', { name: 'Open Matter Info' }).waitFor()

  const benBox = page.getByRole('checkbox', { name: 'Ben Beveridge' })
  const janeBox = page.getByRole('checkbox', { name: 'Jane Doe' })
  assert.equal(await benBox.isChecked(), true, 'logged-in user selected by default')
  assert.equal(await janeBox.isChecked(), false, 'other staff not auto-selected')

  // Description editor: type, format, retain.
  const editor = page.locator('[data-placeholder="Enter instructions"]')
  await editor.click()
  await editor.evaluate(el => el.focus())
  await page.keyboard.type('Call the client to confirm the hearing date.')
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-placeholder="Enter instructions"]')
    return el && (el.textContent || '').includes('Call the client to confirm')
  }, { timeout: 10000 })

  // Rich-text formatting: reset to a known plain-text state, select, and bold via the toolbar.
  await editor.evaluate(el => { el.innerHTML = 'Formatting test text' })
  await editor.evaluate(el => {
    el.focus()
    const range = document.createRange()
    range.selectNodeContents(el)
    const sel = window.getSelection()
    sel.removeAllRanges()
    sel.addRange(range)
  })
  await page.getByRole('button', { name: 'Bold' }).click()
  const html = await editor.evaluate(el => el.innerHTML)
  assert.match(html, /<b>|<strong>|font-weight/i, 'bold formatting applied')

  // Save.
  await page.getByLabel('Title *').fill('New task from test')
  await page.locator('button[type="submit"]').click()
  await page.getByText('New task from test', { exact: true }).waitFor({ timeout: 20000 })

  // Shared records: the new matter task also appears on the firm-wide page.
  await openHash('#tasks')
  await page.getByRole('heading', { name: 'Tasks', exact: true }).waitFor({ timeout: 45000 })
  await page.getByText('New task from test', { exact: true }).waitFor()
  assert.ok(await page.getByText('Review contract', { exact: true }).count() > 0, 'firm-wide page still shows other tasks')

  await page.screenshot({ path: 'test-results/tasks-matter-tab.png', fullPage: true })
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ firmWideTasks: true, tasksTab: true, notUnderUnrelatedTabs: true, matterFiltered: true, matterAutoSelected: true, userAutoAssigned: true, descriptionEditable: true, boldFormatting: true, saveWorks: true, sharedRecords: true, pageErrors: errors }))
} finally {
  await browser.close()
  await new Promise(resolve => server.httpServer.close(resolve))
}
