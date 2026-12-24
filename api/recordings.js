// Consolidated Recordings API. One Vercel function dispatches the unified
// Recordings Inbox / matter endpoints via vercel.json rewrites (?action=...).
// Authorization is firm-staff only; storage writes use the service role on the
// server. Phase A/B uses MOCK adapters + the synthetic directory; real
// PLAUD/Sangoma connectors and a live matter directory are wired in later.

import { requireParalegalUser } from '../lib/paralegal/auth.js'
import { createRecordingStore } from '../lib/recordings/store.js'
import { predictMatterSemantic, createSemanticCompleter } from '../lib/recordings/semanticPrediction.js'
import { createSyncService } from '../lib/recordings/syncService.js'
import { createArchiveService } from '../lib/recordings/archive.js'
import { createMicrosoftTokenStore } from '../lib/paralegal/microsoft/tokenStore.js'
import * as graph from '../lib/paralegal/microsoft/graph.js'
import { RECORDING_SOURCES, RECORDING_STATUS, DEPARTMENTS } from '../lib/recordings/providers.js'
import { SYNTHETIC_DIRECTORY, SYNTHETIC_CONTACTS } from '../lib/recordings/fixtures.js'
import { assertDepartmentAccess, assertFirmWide, scopeFromMemberships, canAccessDepartment, isFirmWide, canAccessAccounting } from '../lib/recordings/access.js'
import { resolveProviders, activeAdapters, isStrictMode, PROVIDER_MODES } from '../lib/recordings/providerMode.js'

function resolveDeps(deps) {
  const providers = deps?.providers || resolveProviders()
  return {
    store: deps?.store || createRecordingStore(),
    providers,
    adapters: deps?.adapters || activeAdapters(providers),
    directory: deps?.directory || SYNTHETIC_DIRECTORY,
    contacts: deps?.contacts || SYNTHETIC_CONTACTS,
    complete: deps?.complete !== undefined ? deps.complete : createSemanticCompleter(),
  }
}

// Throw unless the requesting user may access the given department. Unrestricted
// users (no membership rows) pass; restricted users must hold that department.
async function requireDepartment(deps, department) {
  const scope = await deps.userScope()
  if (!canAccessDepartment(scope, department)) {
    throw Object.assign(new Error('You do not have access to this department.'), { code: 'DEPARTMENT_ACCESS_DENIED', statusCode: 403 })
  }
  return scope
}

// Throws unless the requesting user holds a firm-wide grant (can manage access).
async function requireFirmWide(deps) {
  const scope = await deps.userScope()
  if (!isFirmWide(scope)) {
    throw Object.assign(new Error('Only a firm-wide administrator can manage department access.'), { code: 'FIRM_WIDE_REQUIRED', statusCode: 403 })
  }
  return scope
}

function filterByScope(scope, rows) {
  if (isFirmWide(scope)) return rows
  return (rows || []).filter((r) => scope.includes(r.department))
}

export default async function handler(req, res) {
  const action = String(req.query?.action || '')
  if (req.method === 'OPTIONS') return res.status(204).end()
  try {
    const user = await requireParalegalUser(req)
    const deps = { ...resolveDeps(), user }
    deps.loadMemberships = (id) => deps.store.listMembershipsFor(id)
    deps.userScope = async () => scopeFromMemberships(await deps.loadMemberships(user.id))
    switch (action) {
      case 'status': return status(req, res, deps)
      case 'sync': return sync(req, res, deps)
      case 'list': return list(req, res, deps)
      case 'get': return get(req, res, deps)
      case 'predict': return predict(req, res, deps)
      case 'assign': return assign(req, res, deps)
      case 'dismiss': return dismiss(req, res, deps)
      case 'defer': return defer(req, res, deps)
      case 'archive': return archive(req, res, deps)
      case 'suggestions': return suggestions(req, res, deps)
      case 'capture': return capture(req, res, deps)
      case 'matter': return matter(req, res, deps)
      case 'department_summary': return departmentSummary(req, res, deps)
      case 'department_list': return departmentList(req, res, deps)
      case 'my_scope': return myScope(req, res, deps)
      case 'grant_membership': return grantMembership(req, res, deps)
      case 'revoke_membership': return revokeMembership(req, res, deps)
      case 'list_memberships': return listMemberships(req, res, deps)
      case 'plaud_status': return plaudStatus(req, res, deps)
      default: return res.status(404).json({ ok: false, error: 'Unknown Recordings action.' })
    }
  } catch (error) {
    if (!res.headersSent) res.setHeader('Cache-Control', 'no-store')
    return res.status(error.statusCode || 500).json({ ok: false, error: error.message || 'Recordings request failed.' })
  }
}

async function status(req, res, deps) {
  const providers = await Promise.all(deps.providers.map(async ({ provider, adapter, mode }) => {
    if (!adapter) return { provider, mode, connected: false, disabled: true, note: 'Disabled — no real connection configured; synthetic recordings are never served in this environment.' }
    try {
      const h = await adapter.health()
      return { provider, mode, connected: Boolean(h.connected), account: h.account || null, supports: adapter.supports, note: h.note || null }
    } catch (e) {
      return { provider, mode, connected: false, error: e.message }
    }
  }))
  const plaud = deps.providers.find((p) => p.provider === RECORDING_SOURCES.PLAUD)
  return res.status(200).json({ ok: true, providers, plaud: { mode: plaud?.mode || PROVIDER_MODES.DISABLED }, strict: isStrictMode() })
}

async function plaudStatus(req, res, deps) {
  const plaud = deps.providers.find((p) => p.provider === RECORDING_SOURCES.PLAUD)
  const mode = plaud?.mode || PROVIDER_MODES.DISABLED
  const adapter = plaud?.adapter
  let connected = false
  let account = null
  let error = null
  if (adapter) {
    const h = await adapter.health().catch((e) => ({ connected: false, error: e.message }))
    connected = Boolean(h.connected)
    account = h.account || null
    error = h.error || null
  }
  const real = mode === PROVIDER_MODES.REAL
  const instructions = real
    ? 'PLAUD uses the persistent cloud worker (Railway). Authorize once by running `plaud login` on the worker (see docs/plaud-worker.md). Mio connects via PLAUD_WORKER_URL + PLAUD_WORKER_SECRET.'
    : mode === PROVIDER_MODES.DISABLED
      ? 'PLAUD is disabled in this environment (strict/production): no real connection is configured, and synthetic recordings are never served. Set PLAUD_WORKER_URL + PLAUD_WORKER_SECRET to enable.'
      : 'PLAUD is running in mock mode (non-production only). Set PLAUD_WORKER_URL + PLAUD_WORKER_SECRET to connect Mio to the persistent cloud worker.'
  return res.status(200).json({ ok: true, real, mode, connected, account, error, instructions })
}

async function sync(req, res, deps) {
  const service = createSyncService({ store: deps.store, adapters: deps.adapters, directory: deps.directory, contacts: deps.contacts, complete: deps.complete })
  const result = await service.runSync({ after: req.query?.after || null })
  return res.status(200).json(result)
}


async function list(req, res, deps) {
  const statusFilter = req.query?.status || RECORDING_STATUS.PENDING
  const source = req.query?.source || null
  const rows = await deps.store.listInbox({ status: statusFilter, source, limit: Number(req.query?.limit) || 100 })
  const scope = await deps.userScope()
  return res.status(200).json({ ok: true, recordings: filterByScope(scope, rows) })
}

async function get(req, res, deps) {
  const recording = await deps.store.get(req.query?.id)
  if (!recording) return res.status(404).json({ ok: false, error: 'Recording not found.' })
  await requireDepartment(deps, recording.department)
  return res.status(200).json({ ok: true, recording })
}

async function predict(req, res, deps) {
  const recording = await deps.store.get(req.query?.id)
  if (!recording) return res.status(404).json({ ok: false, error: 'Recording not found.' })
  await requireDepartment(deps, recording.department)
  const result = await predictMatterSemantic({ recording, directory: deps.directory, contacts: deps.contacts, complete: deps.complete })
  return res.status(200).json({ ok: true, prediction: result })
}

async function assign(req, res, deps) {
  const body = req.body || {}
  const recording = await deps.store.get(body.id)
  if (!recording) return res.status(404).json({ ok: false, error: 'Recording not found.' })
  await requireDepartment(deps, recording.department)
  const result = await deps.store.assign({ id: body.id, matterId: body.matterId, participants: body.participants || [], actorUserId: deps.user?.id || null })
  return res.status(200).json({ ok: true, ...result })
}

async function dismiss(req, res, deps) {
  const body = req.body || {}
  const recording = await deps.store.get(body.id)
  if (!recording) return res.status(404).json({ ok: false, error: 'Recording not found.' })
  await requireDepartment(deps, recording.department)
  const result = await deps.store.dismiss({ id: body.id, reason: body.reason || '', actorUserId: deps.user?.id || null })
  return res.status(200).json({ ok: true, ...result })
}

async function defer(req, res, deps) {
  const body = req.body || {}
  const recording = await deps.store.get(body.id)
  if (!recording) return res.status(404).json({ ok: false, error: 'Recording not found.' })
  await requireDepartment(deps, recording.department)
  const result = await deps.store.defer({ id: body.id, actorUserId: deps.user?.id || null })
  return res.status(200).json({ ok: true, ...result })
}

async function matter(req, res, deps) {
  const rows = await deps.store.listByMatter(req.query?.matterId, { limit: Number(req.query?.limit) || 200 })
  const scope = await deps.userScope()
  return res.status(200).json({ ok: true, recordings: filterByScope(scope, rows) })
}

async function suggestions(req, res, deps) {
  const recording = await deps.store.get(req.query?.id)
  if (recording) await requireDepartment(deps, recording.department)
  const rows = await deps.store.listSuggestions(req.query?.id)
  return res.status(200).json({ ok: true, suggestions: rows })
}

async function capture(req, res, deps) {
  const body = req.body || {}
  const result = await deps.store.createManual({
    title: body.title,
    matterId: body.matterId || null,
    durationSec: Number(body.durationSec) || 0,
    audioStorageRef: body.storagePath || null,
    actorUserId: deps.user?.id || null,
  })
  return res.status(200).json({ ok: true, ...result })
}

async function archive(req, res, deps) {
  const recording = await deps.store.get(req.query?.id)
  if (!recording) return res.status(404).json({ ok: false, error: 'Recording not found.' })
  await requireDepartment(deps, recording.department)
  if (!recording.matterId) return res.status(409).json({ ok: false, error: 'Confirm a matter before archiving.' })
  const adapter = deps.adapters.find((a) => a.provider === recording.provider)?.adapter
  if (!adapter) return res.status(501).json({ ok: false, error: 'No adapter for this recording source.' })
  const matterName = deps.directory.find((m) => m.matterId === recording.matterId)?.name || recording.title

  await deps.store.applyStatus(recording.id, 'archive_start', { actorUserId: deps.user?.id || null })
  try {
    const audio = await adapter.getAudio(recording.sourceRecordingId)
    const service = createArchiveService({ loadToken: async () => createMicrosoftTokenStore().load(deps.user?.id), graphImpl: graph })
    const refs = await service.archiveRecording({
      matterName,
      recording,
      audioBytes: audio?.bytes || null,
      audioContentType: audio?.contentType || 'application/octet-stream',
      transcriptSegments: recording.segments || [],
      summary: recording.summary || '',
    })
    const result = await deps.store.applyStatus(recording.id, 'archive_done', {
      actorUserId: deps.user?.id || null,
      extra: { audio_onedrive_ref: refs.audioItemId, audio_checksum: refs.audioChecksum, archived_at: new Date().toISOString() },
    })
    return res.status(200).json({ ok: true, ...result, refs })
  } catch (error) {
    await deps.store.applyStatus(recording.id, 'fail', { actorUserId: deps.user?.id || null, extra: {} }).catch(() => {})
    return res.status(502).json({ ok: false, error: error.message || 'Archive failed.' })
  }
}

async function departmentSummary(req, res, deps) {
  const department = String(req.query?.department || DEPARTMENTS.PERSONAL_INJURY)
  await requireDepartment(deps, department)
  const summary = await deps.store.departmentSummary(department)
  return res.status(200).json({ ok: true, department, summary })
}

async function departmentList(req, res, deps) {
  const department = String(req.query?.department || DEPARTMENTS.PERSONAL_INJURY)
  await requireDepartment(deps, department)
  const rows = await deps.store.listByDepartment(department, {
    channel: req.query?.channel || null,
    missed: req.query?.missed === 'true' ? true : (req.query?.missed === 'false' ? false : null),
    status: req.query?.status || null,
    limit: Number(req.query?.limit) || 200,
  })
  return res.status(200).json({ ok: true, department, recordings: rows })
}

async function myScope(req, res, deps) {
  const scope = await deps.userScope()
  return res.status(200).json({ ok: true, scope, unrestricted: isFirmWide(scope), departments: scope })
}

async function grantMembership(req, res, deps) {
  await requireFirmWide(deps)
  const body = req.body || {}
  const result = await deps.store.grantMembership(body.userId, body.department, deps.user?.id || null)
  return res.status(200).json({ ok: true, ...result })
}

async function revokeMembership(req, res, deps) {
  await requireFirmWide(deps)
  const body = req.body || {}
  const result = await deps.store.revokeMembership(body.userId, body.department)
  return res.status(200).json({ ok: true, ...result })
}

async function listMemberships(req, res, deps) {
  await requireFirmWide(deps)
  const memberships = await deps.store.listMemberships()
  return res.status(200).json({ ok: true, memberships })
}
