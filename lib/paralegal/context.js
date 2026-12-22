// Shared tool context for the Paralegal agent: merges the Need to Set / email /
// calendar tools and the Court Records tools into one ctx object so a single
// agent loop can call any registered tool. Built from the same stores used by
// api/paralegal/actions.js and api/court/index.js to avoid duplicate logic.
import { createClient } from '@supabase/supabase-js'
import { createEmailActions } from './emailActions.js'
import { createCalendarActions } from './calendarActions.js'
import { createSupabaseReviews } from './reviews.js'
import { createActionHistory } from './actionHistory.js'
import { createEmailTokenStore } from '../email/tokenStore.js'
import { usableEmailToken } from '../email/connection.js'
import * as graphMail from '../email/graphMail.js'
import { mapSnapshotToTasks } from './snapshot.js'
import { createIncoming } from './incoming.js'
import { createPortalRegistry } from '../court/portalRegistry.js'
import { createCourtRetrievalStore } from '../court/retrievals.js'
import { createCourtMonitoringStore } from '../court/monitoring.js'
import { syntheticCourtAdapter } from '../court/adapter.js'
import { extractLitigationParties } from '../court/parties.js'
import { applyApprovedChanges } from '../court/partyWrite.js'
import { dedupeFilings } from '../court/filings.js'
import { assertMatterAccess } from './matterAccess.js'
import { isSafeTestingMode } from './safeTestingMode.js'
import { syntheticNeedToSetSnapshot, SYNTHETIC_MATTER_BETA } from './syntheticSnapshot.js'
import { createOneDriveActionsWithGraph } from './onedrive.js'
import { createMicrosoftTokenStore } from './microsoft/tokenStore.js'
import { createWorkTracker } from './workTracker.js'
import { createRecordingStore } from '../recordings/store.js'
import { scopeFromMemberships, canAccessDepartment, isFirmWide } from '../recordings/access.js'
import { PUBLIC_SUPABASE_URL, PUBLIC_SUPABASE_KEY } from '../../src/mioSupabasePublic.js'

function userDb(req) {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || PUBLIC_SUPABASE_KEY
  return createClient(url, key, { global: { headers: { Authorization: String(req.headers?.authorization || '') } }, auth: { persistSession: false, autoRefreshToken: false } })
}

function serviceDb() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
  if (!url || !key) throw Object.assign(new Error('Supabase service role is not configured.'), { code: 'COURT_SERVICE_NOT_CONFIGURED' })
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

async function readMatterLitigationParties(matterId) {
  if (!matterId) return []
  const db = serviceDb()
  const { data, error } = await db.from('matters').select('extra_info').eq('id', matterId).maybeSingle()
  if (error) throw Object.assign(new Error('Could not read matter parties.'), { code: 'COURT_MATTER_READ_FAILED', cause: error })
  const info = data?.extra_info || {}
  return Array.isArray(info.litigation_parties) ? info.litigation_parties : []
}

async function writeMatterLitigationParties(matterId, parties) {
  if (!matterId) throw Object.assign(new Error('A matter id is required to apply party changes.'), { code: 'COURT_MATTER_ID_REQUIRED' })
  const db = serviceDb()
  const { data, error: readError } = await db.from('matters').select('extra_info').eq('id', matterId).maybeSingle()
  if (readError) throw Object.assign(new Error('Could not read matter before party write.'), { code: 'COURT_MATTER_READ_FAILED', cause: readError })
  const current = data?.extra_info || {}
  const { error } = await db.from('matters').update({ extra_info: { ...current, litigation_parties: parties } }).eq('id', matterId)
  if (error) throw Object.assign(new Error('Could not write matter parties.'), { code: 'COURT_MATTER_WRITE_FAILED', cause: error })
  return true
}

// Resolve a matter's search signals and contact recipients from existing Mio
// records (matters + clients + courts). Never falls back to synthetic contacts in
// production — a missing contact yields an empty string so the email composer
// refuses to fabricate a recipient.
async function readMatterRow(matterId) {
  if (!matterId) return null
  try {
    const db = serviceDb()
    const { data, error } = await db.from('matters').select('id, name, cause_number, opposing_counsel, opposing_counsel_email, opposing_party, client_id, court_id').eq('id', matterId).maybeSingle()
    if (error) return null
    return data
  } catch { return null }
}

async function readClientRow(clientId) {
  if (!clientId) return null
  try {
    const db = serviceDb()
    const { data, error } = await db.from('clients').select('id, first_name, last_name, email').eq('id', clientId).maybeSingle()
    if (error) return null
    return data
  } catch { return null }
}

async function readCourtRow(courtId) {
  if (!courtId) return null
  try {
    const db = serviceDb()
    const { data, error } = await db.from('courts').select('id, court_name, coordinator_name, coordinator_email, court_coordinator_email, court_email').eq('id', courtId).maybeSingle()
    if (error) return null
    return data
  } catch { return null }
}

async function resolveMatterContext(matterId) {
  const matter = await readMatterRow(matterId)
  const client = await readClientRow(matter?.client_id)
  const court = await readCourtRow(matter?.court_id)
  const clientName = client ? [client.first_name, client.last_name].filter(Boolean).join(' ') : ''
  return {
    causeNumber: matter?.cause_number || '',
    matterName: matter?.name || '',
    clientName,
    opposingCounsel: matter?.opposing_counsel || '',
    opposingParty: matter?.opposing_party || '',
    contacts: {
      client: client?.email || '',
      court: court?.coordinator_email || court?.court_coordinator_email || court?.court_email || '',
      opposingCounsel: matter?.opposing_counsel_email || '',
    },
  }
}

// Calendar read helpers (Central Time, date-range computation, event type + conflicts).
function centralDateString(d = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d)
  const get = (t) => parts.find((p) => p.type === t)?.value
  return `${get('year')}-${get('month')}-${get('day')}`
}

function addDays(iso, days) {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function computeCalendarRange({ range, startDate, endDate } = {}) {
  if (startDate || endDate) return { startDate: startDate || null, endDate: endDate || null }
  const today = centralDateString()
  if (range === 'today') return { startDate: today, endDate: today }
  if (range === 'tomorrow') return { startDate: addDays(today, 1), endDate: addDays(today, 1) }
  if (range === 'this_week') return { startDate: today, endDate: addDays(today, 7) }
  if (range === 'next_week') return { startDate: addDays(today, 7), endDate: addDays(today, 14) }
  return { startDate: null, endDate: null }
}

function classifyEventType(event = {}) {
  const text = [event.event_category, event.event_subcategory, event.title, event.description].filter(Boolean).join(' ').toLowerCase()
  if (/(hearing|trial|show cause|temporary orders|final orders|bench warrant|contempt)/.test(text)) return 'hearing'
  if (/(mediation|settlement conference)/.test(text)) return 'mediation'
  if (/(deadline|due|expire|answer date|discovery due|statute|limitations|last day)/.test(text)) return 'deadline'
  if (/(meeting|conference|deposition|call|consult)/.test(text)) return 'meeting'
  if (event.event_category) return String(event.event_category).toLowerCase()
  return 'other'
}

function timeOverlaps(a, b) {
  if (!a.start_time || !b.start_time) return true // no times → same-day, flag as potential conflict
  const as = String(a.start_time), ae = String(a.end_time || a.start_time)
  const bs = String(b.start_time), be = String(b.end_time || b.start_time)
  return as < be && bs < ae
}

function detectCalendarConflicts(events = []) {
  const sorted = events.filter((e) => e.start_date).sort((a, b) => String(a.start_date).localeCompare(String(b.start_date)) || String(a.start_time || '').localeCompare(String(b.start_time || '')))
  const conflicts = new Set()
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      const a = sorted[i], b = sorted[j]
      if (String(a.start_date) !== String(b.start_date)) break
      if (timeOverlaps(a, b)) { conflicts.add(a.id); conflicts.add(b.id) }
    }
  }
  return conflicts
}

export function buildAgentContext({ user, req, body = {} }) {
  const safe = isSafeTestingMode()
  // In safe testing mode, fall back to the consistent synthetic fixtures so the
  // Need to Set tools return real (synthetic) tasks instead of an empty list.
  const snapshotRows = Array.isArray(body.snapshot) && body.snapshot.length
    ? body.snapshot
    : (safe ? syntheticNeedToSetSnapshot() : [])
  const tasks = mapSnapshotToTasks(snapshotRows)
  const followUps = []
  const calendar = createCalendarActions({ db: userDb(req) })
  const reviews = createSupabaseReviews()
  const history = createActionHistory()
  const emailStore = createEmailTokenStore()
  const email = createEmailActions({ reviews, history, tokenStore: emailStore, connection: usableEmailToken, graphMail })
  const incoming = createIncoming({ tokenStore: emailStore, connection: usableEmailToken, graphMail })
  const portalRegistry = createPortalRegistry()
  const retrievals = createCourtRetrievalStore()
  const monitoring = createCourtMonitoringStore()
  const adapter = syntheticCourtAdapter()
  const tracker = createWorkTracker()

  // Safe testing mode: simulated external adapters (never real email/court/
  // Outlook/OneDrive). These return realistic synthetic results so the full
  // conversational workflow runs without contacting real accounts.
  const safeSearchEmail = async () => [{
    id: 'sim-email-1',
    subject: 'Re: hearing date — Synthetic Beta Matter',
    from: { emailAddress: { name: 'Court Coordinator', address: 'coordinator@courts.example.test' } },
    receivedDateTime: new Date().toISOString(),
    bodyPreview: 'We can offer March 5 for the setting. Please confirm with your client.',
  }]
  const safeSendEmail = async (reviewId) => {
    const record = await reviews.load(user.id, reviewId)
    if (!record) throw Object.assign(new Error('Review not found.'), { code: 'REVIEW_NOT_FOUND', statusCode: 404 })
    if (record.approved !== true) throw Object.assign(new Error('This draft has not been approved. The attorney must approve the review card before it can be sent.'), { code: 'REVIEW_NOT_APPROVED', statusCode: 409 })
    return { ok: true, simulated: true, note: 'Safe testing mode: no email was sent to a real account.' }
  }
  const safeIncomingRead = async () => {
    const simulated = [{
      id: 'sim-reply-1',
      subject: 'Re: hearing date — Synthetic Beta Matter',
      from: { emailAddress: { name: 'Court Coordinator', address: 'coordinator@courts.example.test' } },
      receivedDateTime: new Date().toISOString(),
      bodyPreview: 'We can offer March 5 for the setting. Please confirm with your client.',
    }]
    const byNames = incoming.associateByNames(simulated, tasks)
    const resumed = await tracker.associateIncoming(user.id, simulated.map((m) => ({ ...m, matterId: SYNTHETIC_MATTER_BETA, subject: m.subject })))
    return { ...byNames, resumed }
  }
  const safeOneDrive = async () => ({ ok: true, simulated: true, items: [{ id: 'sim-drive-1', name: 'Synthetic Alpha Matter', type: 'folder' }], note: 'Simulated OneDrive result (no real account accessed).' })
  let oneDrive = null
  if (!safe) {
    try { oneDrive = createOneDriveActionsWithGraph({ loadToken: async () => createMicrosoftTokenStore().load(user.id) }) } catch { oneDrive = null }
  }

  // Department scope for the AI search layer. Unrestricted users (no membership
  // rows) get `null` (all departments); restricted users get their allowed list.
  let recordingScopePromise = null
  async function recordingScope() {
    if (recordingScopePromise) return recordingScopePromise
    recordingScopePromise = (async () => {
      if (safe) return null
      try {
        const memberships = await createRecordingStore().listMembershipsFor(user.id)
        return scopeFromMemberships(memberships)
      } catch { return [] }
    })()
    return recordingScopePromise
  }

  // OneDrive (firm-wide) gate: department-restricted users cannot browse the
  // firm's OneDrive folders/documents, which span departments.
  async function assertFirmWideOneDrive() {
    if (safe) return
    const scope = await recordingScope()
    if (!isFirmWide(scope)) throw Object.assign(new Error('This action requires firm-wide access.'), { code: 'FIRM_WIDE_REQUIRED', statusCode: 403 })
  }

  return {
    listTasks: async () => ({ source: 'need-to-set', tasks }),
    getTask: async (id) => {
      const task = tasks.find((t) => t.id === id)
      if (!task) throw Object.assign(new Error('Task not found.'), { code: 'TASK_NOT_FOUND', statusCode: 404 })
      return { source: 'need-to-set', task }
    },
    searchEmail: async (args) => {
      if (safe) return safeSearchEmail()
      const matter = args.matterId ? await resolveMatterContext(args.matterId) : {}
      return email.searchEmail({ userId: user.id, query: args.query, matter })
    },
    prepareEmail: async (args) => {
      const matter = await resolveMatterContext(args.taskId)
      const contacts = (Object.keys(body.contacts || {}).length ? body.contacts : matter.contacts)
      return email.prepareEmail({ userId: user.id, taskId: args.taskId, action: args.action, instruction: args.instruction, contacts, tasks })
    },
    sendEmail: (reviewId) => (safe ? safeSendEmail(reviewId) : email.sendEmail({ userId: user.id, reviewId })),
    rejectEmail: (reviewId) => email.rejectEmail({ userId: user.id, reviewId }),
    createCalendarEvent: (args) => calendar.create(args),
    updateCalendarEvent: (eventId, args) => calendar.update(eventId, args),
    listCalendarEvents: async (args) => {
      if (safe) return { today: centralDateString(), startDate: null, endDate: null, events: [], note: 'Safe testing mode: calendar reads are simulated (no real events).' }
      const { startDate, endDate } = computeCalendarRange(args || {})
      const events = await calendar.list({ startDate, endDate })
      // Fallback matter names from the Need-to-Set snapshot (for events whose
      // matter_id is not joined, e.g. an event with no matter row).
      const taskNames = new Map()
      for (const t of tasks) if (t.matterId) taskNames.set(String(t.matterId), t.matterName || t.clientName)
      const conflicts = detectCalendarConflicts(events)
      const enriched = events.map((event) => {
        const matter = event.matters || {}
        const client = matter.clients || {}
        const court = matter.courts || {}
        const matterName = matter.name || taskNames.get(String(event.matter_id || '')) || ''
        return {
          ...event,
          eventType: classifyEventType(event),
          matterName,
          clientName: [client.first_name, client.last_name].filter(Boolean).join(' ') || '',
          courtName: court.court_name || '',
          county: court.county || '',
          assignedToName: [event.team_members?.first_name, event.team_members?.last_name].filter(Boolean).join(' ') || '',
          hasConflict: conflicts.has(event.id),
        }
      })
      return { today: centralDateString(), timezone: 'America/Chicago', startDate, endDate, events: enriched }
    },
    incomingRead: async (args) => {
      if (safe) return safeIncomingRead()
      const replies = await incoming.readReplies({ userId: user.id, top: Number(args.top) || 20 })
      const byNames = incoming.associateByNames(replies, tasks)
      // Automatic resumption: a fresh response that matches an awaiting
      // assignment moves it back to in_progress with its next action.
      const resumed = await tracker.associateIncoming(user.id, replies)
      return { ...byNames, resumed }
    },
    followUps,
    recordFollowUp: async (args) => {
      const entry = { matterId: String(args.matterId || ''), awaiting: String(args.awaiting || ''), nextAction: String(args.nextAction || ''), followUpDate: args.followUpDate || null }
      followUps.push(entry)
      return { recorded: true, ...entry }
    },
    listPortals: async () => ({ source: 'operational', portals: await portalRegistry.list() }),
    retrieveDocket: async (args) => {
      try {
        await assertMatterAccess(serviceDb(), args.matterId, user)
        if (safe) {
          // Testing only: synthetic adapter. Never returns synthetic docket data in
          // production — operational county portal connections are the only source.
          const docket = await adapter.retrieveDocket(args)
          const entries = Array.isArray(docket?.entries) ? docket.entries : []
          let fresh = entries
          let duplicates = []
          if (args.mode === 'missing') {
            const existing = await retrievals.listDocumentKeys(user.id, args.matterId)
            const dedup = dedupeFilings(entries, existing)
            fresh = dedup.fresh
            duplicates = dedup.duplicates
          }
          for (const entry of fresh) {
            await retrievals.record({ userId: user.id, matterId: args.matterId, causeNumber: args.causeNumber, documentKey: entry.documentKey || entry.key || '', status: 'completed', meta: { county: args.county, mode: args.mode || 'all' } })
          }
          return { ...docket, source: 'synthetic', fresh, duplicates, mode: args.mode || 'all' }
        }
        // Production: operational county portal only. Never substitute synthetic data.
        const db = serviceDb()
        const { data: portal, error } = await db.from('mio_court_portals').select('county, clerk, base_url').eq('county', args.county).maybeSingle()
        if (error || !portal) {
          throw Object.assign(new Error(`No operational county portal is configured for ${args.county || 'this county'}. Synthetic docket data is never returned in production.`), { code: 'COURT_PORTAL_NOT_CONFIGURED', statusCode: 501 })
        }
        throw Object.assign(new Error(`Operational docket retrieval for ${portal.county} (${portal.clerk}) requires a live portal session and is not yet automated; no synthetic data is substituted.`), { code: 'COURT_PORTAL_RETRIEVAL_PENDING', statusCode: 501 })
      } catch (error) {
        await retrievals.record({ userId: user.id, matterId: args.matterId, causeNumber: args.causeNumber, status: 'failed', error: error.message })
        throw error
      }
    },
    downloadFiling: async (documentKey, matterId) => ({ ok: false, documentKey, error: 'Operational portal document download is not yet automated; no synthetic document is substituted.' }),
    extractParties: async (docket) => extractLitigationParties(docket || {}),
    applyParties: async (args) => {
      await assertMatterAccess(serviceDb(), args.matterId, user)
      const existing = await readMatterLitigationParties(args.matterId)
      const next = applyApprovedChanges(existing, { additions: args.additions || [], updates: args.updates || [] })
      await writeMatterLitigationParties(args.matterId, next)
      return { parties: next }
    },
    listMonitoring: async () => monitoring.list(user.id),
    saveMonitoring: async (args) => { await assertMatterAccess(serviceDb(), args.matterId, user); return monitoring.save(user.id, args) },
    removeMonitoring: async (id) => monitoring.remove(user.id, id),
    findMatterFolder: async (args) => { await assertFirmWideOneDrive(); return oneDrive ? oneDrive.findMatterFolder(args || {}) : safeOneDrive() },
    listFolder: async (args) => { await assertFirmWideOneDrive(); return oneDrive ? oneDrive.listFolder(args || {}) : safeOneDrive() },
    searchDocuments: async (args) => { await assertFirmWideOneDrive(); return oneDrive ? oneDrive.searchDocuments(args || {}) : safeOneDrive() },
    searchRecordings: async (args) => {
      await assertMatterAccess(serviceDb(), args.matterId, user)
      if (safe) return { source: 'recordings', results: [], note: 'Safe testing mode: recordings search is simulated.' }
      const scope = await recordingScope()
      const results = await createRecordingStore().searchTranscripts({ matterId: args.matterId, query: args.query || '', departments: isFirmWide(scope) ? null : scope })
      return { source: 'recordings', results }
    },
    getRecording: async (recordingId, args) => {
      await assertMatterAccess(serviceDb(), args?.matterId, user)
      if (safe) return { source: 'recordings', recording: null, note: 'Safe testing mode: recording reads are simulated.' }
      const recording = await createRecordingStore().get(recordingId)
      if (!recording) throw Object.assign(new Error('Recording not found.'), { code: 'RECORDING_NOT_FOUND', statusCode: 404 })
      if (!canAccessDepartment(await recordingScope(), recording.department)) throw Object.assign(new Error('You do not have access to this department.'), { code: 'DEPARTMENT_ACCESS_DENIED', statusCode: 403 })
      return { source: 'recordings', recording }
    },
    listRecordingSegments: async (recordingId, args) => {
      if (safe) return { source: 'recordings', segments: [], note: 'Safe testing mode: recording segments are simulated.' }
      const recording = await createRecordingStore().get(recordingId)
      if (!recording) throw Object.assign(new Error('Recording not found.'), { code: 'RECORDING_NOT_FOUND', statusCode: 404 })
      if (!canAccessDepartment(await recordingScope(), recording.department)) throw Object.assign(new Error('You do not have access to this department.'), { code: 'DEPARTMENT_ACCESS_DENIED', statusCode: 403 })
      const { startSec, endSec } = args || {}
      const segments = (recording.segments || []).filter((s) => (startSec == null || s.startSec >= startSec) && (endSec == null || s.endSec <= endSec))
      return { source: 'recordings', segments }
    },
    setReminder: async (args) => {
      const updated = await tracker.updateAssignment(user.id, args.assignmentId, { followUpDate: args.followUpDate || null })
      if (!updated) throw Object.assign(new Error('Assignment not found.'), { code: 'ASSIGNMENT_NOT_FOUND', statusCode: 404 })
      return { assignmentId: updated.id, followUpDate: updated.followUpDate }
    },
    dueReminders: async () => {
      const all = await tracker.listAssignments(user.id)
      const now = Date.now()
      const due = all.filter((a) => a.followUpDate && new Date(a.followUpDate).getTime() <= now && a.status !== 'completed')
      return { due: due.map((a) => ({ id: a.id, instruction: a.instruction, awaiting: a.awaiting, nextAction: a.nextAction, followUpDate: a.followUpDate })) }
    },
  }
}

