// Server-side recordings store (Supabase service role).
//
// All mutations flow through here after the API handler authorizes the caller,
// so service-role credentials never reach the browser. The unique
// (org_id, provider, account_key, source_recording_id) constraint plus the
// derived dedupe_key guarantee a newly transcribed recording produces a single
// inbox row — never duplicate notifications. Pending/dismissed recordings are
// excluded from matter retrieval; a dismissal writes a minimal tombstone so the
// provider-side original is left untouched.

import { recordingDedupeKey, RECORDING_STATUS } from './providers.js'
import { PUBLIC_SUPABASE_URL } from '../../src/mioSupabasePublic.js'

// Pure: canonical recording → database row. `transcript_text` is the searchable
// index (machine-readable segments are stored separately in mio_recording_segments).
export function mapRecordingToRow(rec = {}) {
  const transcriptText = (rec.transcript || []).map((s) => s.text).join('\n')
  return {
    org_id: rec.orgId || 'beveridgelawfirm',
    provider: rec.source,
    account_key: rec.accountKey,
    source_recording_id: rec.sourceRecordingId,
    linked_id: rec.linkedId || null,
    dedupe_key: rec.dedupeKey || null,
    title: rec.title || null,
    started_at: rec.startedAt || null,
    direction: rec.direction || null,
    duration_sec: rec.durationSec || null,
    department: rec.department || null,
    channel: rec.channel || null,
    missed: rec.missed === true,
    disposition: rec.disposition || null,
    status: rec.status || RECORDING_STATUS.PENDING,
    transcript_status: rec.transcriptStatus || null,
    summary: rec.summary || null,
    source_checksum: rec.checksum || null,
    transcript_text: transcriptText || null,
    metadata: rec.metadata && typeof rec.metadata === 'object' ? rec.metadata : {},
    imported_at: rec.importedAt || new Date().toISOString(),
    user_edited: false,
  }
}

// Pure: validate a status transition. Returns the next status, or null when the
// action is not allowed from the current status.
export function transitionStatus(current = '', action = '') {
  const c = String(current || '')
  switch (action) {
    case 'confirm':
      return (c === RECORDING_STATUS.PENDING || c === RECORDING_STATUS.DEFERRED || c === RECORDING_STATUS.FAILED) ? RECORDING_STATUS.CONFIRMED : null
    case 'dismiss':
      return (c === RECORDING_STATUS.PENDING || c === RECORDING_STATUS.DEFERRED) ? RECORDING_STATUS.DISMISSED : null
    case 'defer':
      return (c === RECORDING_STATUS.PENDING) ? RECORDING_STATUS.DEFERRED : null
    case 'archive_start':
      return (c === RECORDING_STATUS.CONFIRMED) ? RECORDING_STATUS.ARCHIVING : null
    case 'archive_done':
      return (c === RECORDING_STATUS.ARCHIVING) ? RECORDING_STATUS.ARCHIVED : null
    case 'fail':
      return RECORDING_STATUS.FAILED
    default:
      return null
  }
}

// Pure: map a database row back to the camelCase shape the UI/tools consume.
export function mapRecordingRow(row = {}) {
  return {
    id: row.id,
    orgId: row.org_id,
    provider: row.provider,
    accountKey: row.account_key,
    sourceRecordingId: row.source_recording_id,
    linkedId: row.linked_id,
    dedupeKey: row.dedupe_key,
    title: row.title,
    startedAt: row.started_at,
    direction: row.direction,
    durationSec: row.duration_sec,
    department: row.department,
    channel: row.channel,
    missed: row.missed === true,
    disposition: row.disposition,
    status: row.status,
    matterId: row.matter_id,
    transcriptStatus: row.transcript_status,
    summary: row.summary,
    audioStorageRef: row.audio_storage_ref,
    audioOneDriveRef: row.audio_onedrive_ref,
    audioChecksum: row.audio_checksum,
    sourceChecksum: row.source_checksum,
    userEdited: row.user_edited,
    dismissedReason: row.dismissed_reason,
    metadata: row.metadata,
    importedAt: row.imported_at,
    confirmedAt: row.confirmed_at,
    archivedAt: row.archived_at,
  }
}

// Pure: aggregate a department's recordings into the dashboard summary (call
// logs, missed calls, voicemails, recordings, and potential-client leads).
export function summarizeDepartment(recordings = []) {
  const rows = Array.isArray(recordings) ? recordings : []
  const calls = rows.filter((r) => r.channel === 'call' && !r.missed)
  const incomingCalls = calls.filter((r) => r.direction === 'inbound')
  const outgoingCalls = calls.filter((r) => r.direction === 'outbound')
  const missedCalls = rows.filter((r) => r.missed === true)
  const voicemails = rows.filter((r) => r.channel === 'voicemail')
  const recorded = rows.filter((r) => (r.transcriptStatus === 'ready' || r.summary) && r.channel === 'call')
  const leads = rows.filter((r) => r.status === 'pending' && !r.missed && (r.channel === 'voicemail' || (r.channel === 'call' && !r.matterId)))
  return {
    total: rows.length,
    calls,
    incomingCalls,
    outgoingCalls,
    missedCalls,
    voicemails,
    recordings: recorded,
    leads,
    counts: {
      calls: calls.length,
      incomingCalls: incomingCalls.length,
      outgoingCalls: outgoingCalls.length,
      missedCalls: missedCalls.length,
      voicemails: voicemails.length,
      recordings: recorded.length,
      leads: leads.length,
    },
  }
}

function serverConfig(env = process.env) {
  return {
    url: env.SUPABASE_URL || env.VITE_SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || PUBLIC_SUPABASE_URL || '',
    serviceKey: env.SUPABASE_SERVICE_ROLE_KEY || '',
  }
}

export function createRecordingStore({ url, serviceKey, supabase = null, env = process.env } = {}) {
  const cfg = url && serviceKey ? { url, serviceKey } : serverConfig(env)
  if (!cfg.url || !cfg.serviceKey) {
    throw Object.assign(new Error('Supabase service role is not configured for recordings storage.'), { code: 'REC_STORE_NOT_CONFIGURED' })
  }
  // Lazy client: the Supabase SDK is imported only when no client is injected,
  // so the pure helpers stay importable in unit tests without the SDK's
  // transitive ESM dependencies.
  const injected = supabase
  let clientPromise = null
  async function db() {
    if (injected) return injected
    if (!clientPromise) {
      const { createClient } = await import('@supabase/supabase-js')
      clientPromise = createClient(cfg.url, cfg.serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
    }
    return clientPromise
  }
  const table = async () => (await db()).from('mio_recordings')

  function error(action, cause) {
    return Object.assign(new Error(`Recordings store: ${action} failed.`), { code: 'REC_STORE_FAILED', cause })
  }

  async function upsertFromProvider(rec) {
    const dedupeKey = rec.dedupeKey || recordingDedupeKey({ source: rec.source, accountKey: rec.accountKey, sourceRecordingId: rec.sourceRecordingId })
    const existing = await (await table()).select('id, status').eq('dedupe_key', dedupeKey).maybeSingle()
    if (existing.error) throw error('upsert (check)', existing.error)
    if (existing.data) return { id: existing.data.id, created: false, dedupeKey }
    const row = mapRecordingToRow({ ...rec, dedupeKey })
    const { data, error: insertError } = await (await table()).insert(row).select('id').single()
    if (insertError) throw error('upsert (insert)', insertError)
    return { id: data.id, created: true, dedupeKey }
  }

  async function listInbox({ status = RECORDING_STATUS.PENDING, source = null, limit = 100 } = {}) {
    let q = (await table()).select('*').order('started_at', { ascending: false }).limit(Math.min(Number(limit) || 100, 500))
    if (status) q = q.eq('status', status)
    if (source) q = q.eq('provider', source)
    const { data, error: listError } = await q
    if (listError) throw error('list inbox', listError)
    return (data || []).map(mapRecordingRow)
  }

  async function listByMatter(matterId, { limit = 200 } = {}) {
    const { data, error: listError } = await (await table())
      .select('*')
      .eq('matter_id', matterId)
      .in('status', [RECORDING_STATUS.CONFIRMED, RECORDING_STATUS.ARCHIVING, RECORDING_STATUS.ARCHIVED])
      .order('started_at', { ascending: false })
      .limit(Math.min(Number(limit) || 200, 500))
    if (listError) throw error('list by matter', listError)
    return (data || []).map(mapRecordingRow)
  }

  async function get(id) {
    const { data, error: getError } = await (await table()).select('*').eq('id', id).maybeSingle()
    if (getError) throw error('get', getError)
    if (!data) return null
    const segments = await (await db()).from('mio_recording_segments').select('*').eq('recording_id', id).order('start_sec', { ascending: true })
    const candidates = await (await db()).from('mio_recording_candidates').select('*').eq('recording_id', id)
    const participants = await (await db()).from('mio_recording_participants').select('*').eq('recording_id', id)
    return {
      ...mapRecordingRow(data),
      segments: (segments.data || []).map((s) => ({ id: s.id, startSec: s.start_sec, endSec: s.end_sec, speaker: s.speaker, text: s.text, version: s.version })),
      candidates: (candidates.data || []).map((c) => ({ id: c.id, matterId: c.matter_id, contactId: c.contact_id, confidenceTier: c.confidence_tier, evidence: c.evidence, conflict: c.conflict, reason: c.reason })),
      participants: (participants.data || []).map((p) => ({ id: p.id, contactId: p.contact_id, name: p.name, phone: p.phone, phoneProvenance: p.phone_provenance, role: p.role })),
    }
  }

  async function assign({ id, matterId, participants = [], actorUserId = null }) {
    const cur = await get(id)
    const next = transitionStatus(cur?.status, 'confirm')
    if (!next) throw Object.assign(new Error('This recording cannot be confirmed from its current status.'), { code: 'REC_BAD_TRANSITION', statusCode: 409 })
    const { error: updateError } = await (await table()).update({ matter_id: matterId, status: next, confirmed_at: new Date().toISOString() }).eq('id', id)
    if (updateError) throw error('assign', updateError)
    for (const p of participants) {
      await (await db()).from('mio_recording_participants').insert({ recording_id: id, contact_id: p.contactId || null, name: p.name || null, phone: p.phone || null, phone_provenance: p.phoneProvenance || null, role: p.role || null })
    }
    await appendAudit(id, actorUserId, 'confirm', { matterId, participants })
    return { id, status: next, matterId }
  }

  async function dismiss({ id, reason = '', actorUserId = null }) {
    const cur = await get(id)
    const next = transitionStatus(cur?.status, 'dismiss')
    if (!next) throw Object.assign(new Error('This recording cannot be dismissed from its current status.'), { code: 'REC_BAD_TRANSITION', statusCode: 409 })
    const { error: updateError } = await (await table()).update({ status: next, dismissed_reason: reason || null, matter_id: null }).eq('id', id)
    if (updateError) throw error('dismiss', updateError)
    if (cur) {
      await (await db()).from('mio_recording_dismissals').upsert(
        { org_id: cur.orgId, provider: cur.provider, account_key: cur.accountKey, source_recording_id: cur.sourceRecordingId, dismissed_at: new Date().toISOString(), reason: reason || null },
        { onConflict: 'org_id,provider,account_key,source_recording_id' },
      )
    }
    await appendAudit(id, actorUserId, 'dismiss', { reason })
    return { id, status: next }
  }

  async function defer({ id, actorUserId = null }) {
    const cur = await get(id)
    const next = transitionStatus(cur?.status, 'defer')
    if (!next) throw Object.assign(new Error('This recording cannot be deferred from its current status.'), { code: 'REC_BAD_TRANSITION', statusCode: 409 })
    const { error: updateError } = await (await table()).update({ status: next }).eq('id', id)
    if (updateError) throw error('defer', updateError)
    await appendAudit(id, actorUserId, 'defer', {})
    return { id, status: next }
  }

  async function createManual({ title, matterId, durationSec, audioStorageRef, actorUserId, transcript = [] }) {
    const sourceRecordingId = `mic-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const dedupeKey = recordingDedupeKey({ source: 'mio', accountKey: 'browser', sourceRecordingId })
    const row = mapRecordingToRow({
      orgId: 'beveridgelawfirm', source: 'mio', accountKey: 'browser',
      sourceRecordingId, dedupeKey, title: title || 'In-person recording',
      startedAt: new Date().toISOString(), direction: 'in_person', durationSec,
      status: matterId ? RECORDING_STATUS.CONFIRMED : RECORDING_STATUS.PENDING, transcript,
    })
    row.matter_id = matterId || null
    row.audio_storage_ref = audioStorageRef || null
    const { data, error: insertError } = await (await table()).insert(row).select('id').single()
    if (insertError) throw error('create manual', insertError)
    await appendAudit(data.id, actorUserId, 'capture', { title, matterId })
    return { id: data.id }
  }

  async function applyStatus(id, action, { extra = {}, actorUserId = null } = {}) {
    const cur = await get(id)
    const next = transitionStatus(cur?.status, action)
    if (!next) throw Object.assign(new Error(`Cannot apply "${action}" from "${cur?.status || 'unknown'}".`), { code: 'REC_BAD_TRANSITION', statusCode: 409 })
    const { error: updateError } = await (await table()).update({ status: next, ...extra }).eq('id', id)
    if (updateError) throw error(`apply ${action}`, updateError)
    await appendAudit(id, actorUserId, action, extra)
    return { id, status: next }
  }

  async function saveCandidates(recordingId, candidates = []) {
    const rows = candidates.map((c) => ({
      recording_id: recordingId,
      matter_id: c.matterId || null,
      contact_id: c.contactId || null,
      confidence_tier: c.confidenceTier || 'unknown',
      evidence: Array.isArray(c.evidence) ? c.evidence : [],
      conflict: Boolean(c.conflict),
      reason: c.reason || null,
    }))
    const { error: saveError } = await (await db()).from('mio_recording_candidates').insert(rows)
    if (saveError) throw error('save candidates', saveError)
    return { recordingId, saved: rows.length }
  }

  async function searchTranscripts({ matterId, query = '', departments = null }) {
    let q = (await db()).from('mio_recordings')
      .select('id, title, started_at, summary, transcript_text, transcript_status, department')
      .eq('matter_id', matterId)
      .in('status', [RECORDING_STATUS.CONFIRMED, RECORDING_STATUS.ARCHIVING, RECORDING_STATUS.ARCHIVED])
      .order('started_at', { ascending: false })
      .limit(50)
    if (Array.isArray(departments)) q = q.in('department', departments)
    if (query) q = q.ilike('transcript_text', `%${String(query).replace(/[%_]/g, '')}%`)
    const { data, error: searchError } = await q
    if (searchError) throw error('search transcripts', searchError)
    return (data || []).map((r) => ({
      id: r.id,
      title: r.title,
      startedAt: r.started_at,
      summary: r.summary,
      transcriptStatus: r.transcript_status,
      department: r.department,
      snippet: r.transcript_text || '',
    }))
  }

  async function appendAudit(recordingId, actorUserId, action, detail = {}) {
    const { error: auditError } = await (await db()).from('mio_recording_audit_events').insert({
      recording_id: recordingId,
      actor_user_id: actorUserId || null,
      action,
      after: detail && typeof detail === 'object' ? detail : {},
    })
    if (auditError) throw error('append audit', auditError)
    return true
  }

  async function saveSuggestions(recordingId, { tasks = [], billing = null }) {
    const rows = []
    for (const t of tasks || []) {
      rows.push({
        recording_id: recordingId,
        matter_id: t.matterId || null,
        suggestion: t.suggestion,
        participant_name: t.participant || null,
        source_timestamp: t.sourceTimestamp ?? null,
        proposed_due_date: t.proposedDueDate || null,
        evidence: Array.isArray(t.evidence) ? t.evidence : [],
        status: 'pending',
      })
    }
    if (billing) {
      rows.push({
        recording_id: recordingId,
        matter_id: billing.matterId || null,
        suggestion: billing.description,
        participant_name: null,
        source_timestamp: billing.sourceTimestamp ?? null,
        proposed_due_date: null,
        evidence: Array.isArray(billing.evidence) ? billing.evidence : [],
        status: 'pending',
      })
    }
    if (!rows.length) return { recordingId, saved: 0 }
    const { error: suggestError } = await (await db()).from('mio_recording_task_suggestions').insert(rows)
    if (suggestError) throw error('save suggestions', suggestError)
    return { recordingId, saved: rows.length }
  }

  async function listSuggestions(recordingId) {
    const { data, error: listError } = await (await db()).from('mio_recording_task_suggestions').select('*').eq('recording_id', recordingId)
    if (listError) throw error('list suggestions', listError)
    return (data || []).map((s) => ({ id: s.id, matterId: s.matter_id, suggestion: s.suggestion, participantName: s.participant_name, sourceTimestamp: s.source_timestamp, proposedDueDate: s.proposed_due_date, evidence: s.evidence, status: s.status }))
  }

  async function listByDepartment(department, { channel = null, missed = null, status = null, limit = 200 } = {}) {
    let q = (await table()).select('*').eq('department', department).order('started_at', { ascending: false }).limit(Math.min(Number(limit) || 200, 500))
    if (channel) q = q.eq('channel', channel)
    if (missed != null) q = q.eq('missed', missed)
    if (status) q = q.eq('status', status)
    const { data, error: listError } = await q
    if (listError) throw error('list by department', listError)
    return (data || []).map(mapRecordingRow)
  }

  async function departmentSummary(department) {
    const { data, error: listError } = await (await table()).select('*').eq('department', department).order('started_at', { ascending: false }).limit(500)
    if (listError) throw error('department summary', listError)
    return summarizeDepartment((data || []).map(mapRecordingRow))
  }

  async function grantMembership(userId, department, grantedBy = null) {
    const { error: grantError } = await (await db()).from('mio_department_memberships').upsert(
      { user_id: userId, department, granted_by: grantedBy || null, created_at: new Date().toISOString() },
      { onConflict: 'user_id,department' },
    )
    if (grantError) throw error('grant membership', grantError)
    return { userId, department, granted: true }
  }

  async function revokeMembership(userId, department) {
    const { error: revokeError } = await (await db()).from('mio_department_memberships').delete().eq('user_id', userId).eq('department', department)
    if (revokeError) throw error('revoke membership', revokeError)
    return { userId, department, revoked: true }
  }

  async function listMemberships() {
    const { data, error: listError } = await (await db()).from('mio_department_memberships').select('*')
    if (listError) throw error('list memberships', listError)
    return (data || []).map((m) => ({ userId: m.user_id, department: m.department, grantedBy: m.granted_by, createdAt: m.created_at }))
  }

  async function listMembershipsFor(userId) {
    const { data, error: listError } = await (await db()).from('mio_department_memberships').select('*').eq('user_id', userId)
    if (listError) throw error('list memberships for user', listError)
    return (data || []).map((m) => ({ userId: m.user_id, department: m.department, grantedBy: m.granted_by, createdAt: m.created_at }))
  }

  return Object.freeze({
    upsertFromProvider, listInbox, listByMatter, get, assign, dismiss, defer,
    saveCandidates, searchTranscripts, appendAudit, saveSuggestions, listSuggestions,
    applyStatus, createManual, listByDepartment, departmentSummary,
    grantMembership, revokeMembership, listMemberships, listMembershipsFor,
  })
}
