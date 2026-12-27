// Consolidated Recordings handler. Dispatched from the consolidated Paralegal
// API (`api/paralegal.js`) via ?recordings=1 to stay within the Hobby plan's
// serverless-function limit. Authorization is firm-staff only; storage writes
// use the service role on the server.

import { requireParalegalUser } from '../paralegal/auth.js'
import { createRecordingStore } from './store.js'
import { assertRecordingsPreviewIsolation } from './previewIsolation.js'
import { sangomaPreviewStatus, readSangomaPreview } from './sangomaPreview.js'
import { assertRecordingsActionScope } from './sangomaAccessGate.js'
import { predictMatterSemantic, createSemanticCompleter } from './semanticPrediction.js'
import { createSyncService } from './syncService.js'
import { createArchiveService } from './archive.js'
import { createMicrosoftTokenStore } from '../paralegal/microsoft/tokenStore.js'
import * as graph from '../paralegal/microsoft/graph.js'
import { RECORDING_SOURCES, RECORDING_STATUS, DEPARTMENTS } from './providers.js'
import { SYNTHETIC_DIRECTORY, SYNTHETIC_CONTACTS } from './fixtures.js'
import { assertDepartmentAccess, assertFirmWide, scopeFromMemberships, canAccessDepartment, isFirmWide, canAccessAccounting } from './access.js'
import { resolveProviders, isStrictMode, PROVIDER_MODES } from './providerMode.js'
import { createPlaudConnection } from './plaudConnection.js'
import { plaudConfig } from './plaudConfig.js'
import { buildAuthorizationUrl, generatePkcePair, registerClient, exchangeAuthorizationCode } from './plaudMcp.js'
import { signState, verifyState } from './plaudOauth.js'
import { createPlaudTokenStore } from './plaudTokenStore.js'

function resolveDeps(deps) {
  const providers = deps?.providers || resolveProviders()
  return {
    store: deps?.store || createRecordingStore(),
    providers,
    plaudConnection: deps?.plaudConnection || createPlaudConnection(),
    directory: deps?.directory || SYNTHETIC_DIRECTORY,
    contacts: deps?.contacts || SYNTHETIC_CONTACTS,
    complete: deps?.complete !== undefined ? deps.complete : createSemanticCompleter(),
  }
}

// Resolve the adapters used for sync/archive. PLAUD precedence:
//   1. live MCP OAuth connection (primary)
//   2. providerMode transport — Railway worker / local CLI (fallback)
// In strict mode a provider is real or disabled, never mock (providerMode).
async function resolveSyncAdapters({ plaudConnection, providers }) {
  const adapters = []
  const livePlaud = await plaudConnection.getAdapter().catch(() => null)
  if (livePlaud) {
    adapters.push({ provider: RECORDING_SOURCES.PLAUD, adapter: livePlaud, mode: PROVIDER_MODES.REAL })
  } else {
    const plaud = providers.find((p) => p.provider === RECORDING_SOURCES.PLAUD)
    if (plaud?.adapter) adapters.push({ provider: plaud.provider, adapter: plaud.adapter, mode: plaud.mode })
  }
  const sangoma = providers.find((p) => p.provider === RECORDING_SOURCES.SANGOMA)
  if (sangoma?.adapter) adapters.push({ provider: sangoma.provider, adapter: sangoma.adapter, mode: sangoma.mode })
  return adapters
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

export async function recordingsHandler(req, res) {
  const action = String(req.query?.action || '')
  if (req.method === 'OPTIONS') return res.status(204).end()

  try { assertRecordingsPreviewIsolation() }
  catch (error) {
    res.setHeader('Cache-Control', 'no-store')
    return res.status(error.statusCode || 503).json({ ok: false, code: error.code, error: error.message })
  }

  // Unauthenticated: PLAUD OAuth callback (browser redirect from PLAUD).
  if (action === 'plaud_callback') return plaudCallback(req, res)

  // Cron: service-role sync gated by CRON_SECRET (no user session).
  if (action === 'cron_sync') return cronSync(req, res)

  try {
    const user = await requireParalegalUser(req)
    const deps = { ...resolveDeps(), user }
    deps.loadMemberships = (id) => deps.store.listMembershipsFor(id)
    deps.userScope = async () => scopeFromMemberships(await deps.loadMemberships(user.id))
    // Do not connect to providers or allow service-role writes for a
    // department-only user. Individual reads still enforce record scope.
    assertRecordingsActionScope(action, await deps.userScope())
    if (action === 'sync' || action === 'archive') deps.adapters = await resolveSyncAdapters(deps)
    switch (action) {
      case 'sangoma_preview_status':
        res.setHeader('Cache-Control', 'no-store')
        return res.status(200).json({ ok: true, ...sangomaPreviewStatus() })
      case 'sangoma_preview':
        res.setHeader('Cache-Control', 'no-store')
        if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Use POST for the Sangoma test.' })
        return res.status(200).json({ ok: true, ...await readSangomaPreview({ scope: await deps.userScope(), date: req.body?.date }) })
      case 'status': return await status(req, res, deps)
      case 'sync': return await sync(req, res, deps)
      case 'list': return await list(req, res, deps)
      case 'get': return await get(req, res, deps)
      case 'predict': return await predict(req, res, deps)
      case 'assign': return await assign(req, res, deps)
      case 'dismiss': return await dismiss(req, res, deps)
      case 'defer': return await defer(req, res, deps)
      case 'archive': return await archive(req, res, deps)
      case 'suggestions': return await suggestions(req, res, deps)
      case 'capture': return await capture(req, res, deps)
      case 'matter': return await matter(req, res, deps)
      case 'department_summary': return await departmentSummary(req, res, deps)
      case 'department_list': return await departmentList(req, res, deps)
      case 'my_scope': return await myScope(req, res, deps)
      case 'grant_membership': return await grantMembership(req, res, deps)
      case 'revoke_membership': return await revokeMembership(req, res, deps)
      case 'list_memberships': return await listMemberships(req, res, deps)
      case 'plaud_authorize': return await plaudAuthorize(req, res, deps)
      case 'plaud_status': return await plaudStatus(req, res, deps)
      case 'plaud_disconnect': return await plaudDisconnect(req, res, deps)
      case 'plaud_test': return await plaudTest(req, res, deps)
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
  const status = await deps.plaudConnection.getStatus().catch(() => ({ connected: false }))
  const plaud = deps.providers.find((p) => p.provider === RECORDING_SOURCES.PLAUD)
  return res.status(200).json({
    ok: true,
    ...status,
    fallback: plaud?.mode || PROVIDER_MODES.DISABLED,
    strict: isStrictMode(),
    instructions: 'PLAUD connects via OAuth 2.1 (PKCE) to the hosted MCP server (mcp.plaud.ai). Use "Connect PLAUD" to authorize. The Railway worker is an optional fallback (PLAUD_WORKER_URL + PLAUD_WORKER_SECRET).',
  })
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

// --- PLAUD MCP OAuth (primary) + live connection -------------------------------

function redirectBase(req) {
  const proto = req.headers?.['x-forwarded-proto'] || 'https'
  const host = req.headers?.host || 'case-controller-mio.vercel.app'
  return `${proto}://${host}`
}

async function plaudAuthorize(req, res, deps) {
  const cfg = deps.plaudConnection.cfg
  if (!cfg.encKey) {
    return res.status(503).json({ ok: false, error: 'PLAUD OAuth is not configured (RECORDINGS_ENC_KEY is missing).' })
  }
  const redirectUri = cfg.redirectUri || `${redirectBase(req)}/api/plaud/callback`
  // Dynamic client registration (RFC 7591). PLAUD issues no fixed third-party
  // client_id, so each deployment registers its own client. The returned client_id
  // is carried through the signed state to the callback (no extra persistence).
  let clientId = cfg.clientId
  if (!clientId) {
    const reg = await registerClient({ clientName: 'case-controller-mio', redirectUris: [redirectUri] })
    clientId = reg.client_id
  }
  const { codeVerifier, codeChallenge } = await generatePkcePair()
  const state = signState({ codeVerifier, clientId, ts: Date.now() }, cfg.encKey)
  const authorizeUrl = buildAuthorizationUrl({
    authorizationUrl: cfg.authorizationUrl,
    clientId,
    redirectUri,
    scopes: cfg.scopes,
    codeChallenge,
    state,
  })
  return res.status(200).json({ ok: true, authorizeUrl, clientId })
}

async function plaudDisconnect(req, res, deps) {
  await deps.plaudConnection.disconnect()
  return res.status(200).json({ ok: true, connected: false })
}

async function plaudTest(req, res, deps) {
  const adapter = await deps.plaudConnection.getAdapter().catch(() => null)
  if (!adapter) return res.status(409).json({ ok: false, error: 'PLAUD is not connected. Connect the account first.' })
  const recent = await adapter.listRecent({})
  const sample = recent.slice(0, 3).map((r) => ({ id: r.sourceRecordingId, title: r.title, startedAt: r.startedAt, durationSec: r.durationSec }))
  let transcriptSegments = null
  let transcriptError = null
  if (recent[0]) {
    try { transcriptSegments = (await adapter.getTranscript(recent[0].sourceRecordingId)).length } catch (e) { transcriptError = e.message }
  }
  return res.status(200).json({ ok: true, recordingsFound: recent.length, sample, transcriptSegments, transcriptError })
}

// --- PLAUD OAuth callback (unauthenticated browser redirect) --------------------

async function plaudCallback(req, res) {
  const { code, state, error: oauthError, error_description } = req.query || {}
  if (oauthError) {
    return res.redirect(302, `/?plaud=error&reason=${encodeURIComponent(String(oauthError))}`)
  }
  if (!code || !state) {
    return res.status(400).send('Missing authorization code or state.')
  }
  try {
    const cfg = plaudConfig()
    const payload = verifyState(String(state), cfg.encKey)
    if (!payload || !payload.codeVerifier) {
      return res.status(400).send('Invalid or expired authorization state. Please retry connecting PLAUD.')
    }
    const redirectUri = cfg.redirectUri || `${redirectBase(req)}/api/plaud/callback`
    const clientId = payload.clientId || cfg.clientId
    const tokenSet = await exchangeAuthorizationCode({
      tokenUrl: cfg.tokenUrl,
      clientId,
      clientSecret: cfg.clientSecret,
      redirectUri,
      code: String(code),
      codeVerifier: payload.codeVerifier,
    })
    const store = createPlaudTokenStore({ env: process.env })
    await store.save({
      accessToken: tokenSet.access_token,
      refreshToken: tokenSet.refresh_token || '',
      expiresAt: tokenSet.expires_in ? new Date(Date.now() + Number(tokenSet.expires_in) * 1000).toISOString() : null,
      scopes: String(tokenSet.scope || cfg.scopes || '').split(/[\s,]+/).filter(Boolean),
      accountLabel: payload.accountLabel || null,
      clientId,
    })
    return res.redirect(302, '/?plaud=connected')
  } catch (err) {
    return res.redirect(302, `/?plaud=error&reason=${encodeURIComponent(err?.message || 'Connection failed.')}`)
  }
}

// --- Scheduled sync (cron, CRON_SECRET-gated) -------------------------------------

function cronAuthorized(req, env = process.env) {
  const secret = String(env.CRON_SECRET || '').trim()
  if (!secret) return false
  const header = String(req.headers?.authorization || '').trim()
  return header === `Bearer ${secret}`
}

async function cronSync(req, res) {
  if (!cronAuthorized(req)) return res.status(401).json({ ok: false, error: 'Unauthorized sync.' })
  try {
    const providers = resolveProviders()
    const adapters = await resolveSyncAdapters({ plaudConnection: createPlaudConnection(), providers })
    if (isStrictMode()) {
      const mockish = providers.filter((p) => p.mode === PROVIDER_MODES.MOCK)
      if (mockish.length) {
        return res.status(503).json({
          ok: false,
          error: 'Sync blocked in strict mode: provider(s) would run in mock mode — ' + mockish.map((p) => p.provider).join(', ') + '. Configure a real connection or disable the sync.',
        })
      }
      if (adapters.length === 0) {
        return res.status(200).json({ ok: true, note: 'No live providers configured; nothing to synchronize.', summary: [] })
      }
    }
    const service = createSyncService({ store: createRecordingStore(), adapters, directory: SYNTHETIC_DIRECTORY, contacts: SYNTHETIC_CONTACTS })
    const result = await service.runSync({ after: req.query?.after || null })
    return res.status(200).json(result)
  } catch (error) {
    return res.status(error.statusCode || 500).json({ ok: false, error: error.message || 'Sync failed.' })
  }
}

