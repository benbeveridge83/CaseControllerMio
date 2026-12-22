// Sangoma PBXact provider adapter (mock).
//
// Sangoma's CDR GraphQL exposes uniqueid, linkedid, calldate, clid, src, dst,
// did, duration, billsec, disposition, and recordingfile; the recording file
// name is not itself a download endpoint. This mock maps those CDR fields into
// the canonical recording shape, preserves caller ID as evidence (not proof of
// identity), and groups call legs by linkedid without collapsing distinct
// recordings. The real OAuth/GraphQL transport is injected later.

import { RECORDING_SOURCES, CALL_DIRECTION, PHONE_PROVENANCE, normalizeRecording } from './providers.js'
import { phoneKey } from './phones.js'
import { syntheticSangomaRecordings, SANGOMA_ROUTING } from './fixtures.js'

function phonesFromCdr(raw) {
  const out = []
  const push = (number, label, provenance) => {
    const key = phoneKey(number)
    if (!key) return
    out.push({ number: String(number), label, provenance })
  }
  // External party depends on direction. Preserve both legs but mark the one
  // that is the firm's own DID vs the remote party where determinable.
  if (raw.direction === 'inbound') {
    push(raw.src, 'caller', PHONE_PROVENANCE.SOURCE)
    push(raw.dst, 'firm_line', PHONE_PROVENANCE.SOURCE)
  } else if (raw.direction === 'outbound') {
    push(raw.dst, 'called', PHONE_PROVENANCE.SOURCE)
    push(raw.src, 'firm_line', PHONE_PROVENANCE.SOURCE)
  } else {
    push(raw.src, 'src', PHONE_PROVENANCE.SOURCE)
    push(raw.dst, 'dst', PHONE_PROVENANCE.SOURCE)
  }
  return out
}

// Map the firm's DID (the line the call arrived on) to a practice department.
// This preserves Sangoma IVR routing (Press 1 → 832-221-1998 Personal Injury;
// Press 2 → existing Family Law lines) so PI vs Family Law traffic stays distinct.
function departmentForCdr(raw, routingMap) {
  const did = phoneKey(raw.did || raw.dst || '')
  if (!did) return raw.department || null
  for (const [number, dept] of Object.entries(routingMap || {})) {
    if (phoneKey(number) === did) return dept
  }
  return raw.department || null
}

export function createSangomaAdapter({ accountKey = 'pbxact-main', fixtures = null, routing = SANGOMA_ROUTING, now } = {}) {
  const rows = (fixtures || syntheticSangomaRecordings()).map((r) => ({ ...r }))
  const normalize = (r) => normalizeRecording(
    { ...r, phones: phonesFromCdr(r), direction: r.direction === 'inbound' ? CALL_DIRECTION.INBOUND : CALL_DIRECTION.UNKNOWN, department: departmentForCdr(r, routing) },
    { source: RECORDING_SOURCES.SANGOMA, accountKey, now },
  )

  async function health() {
    return { ok: true, connected: true, account: accountKey, note: 'mock adapter (no real PBXact accessed)' }
  }

  async function listRecent({ after } = {}) {
    let out = rows.map(normalize)
    if (after) out = out.filter((r) => (r.startedAt || '') > String(after))
    out.sort((a, b) => String(b.startedAt || '').localeCompare(String(a.startedAt || '')))
    return out
  }

  async function getDetails(id) {
    const row = rows.find((r) => r.uniqueid === id)
    if (!row) throw Object.assign(new Error('Call record not found.'), { code: 'NOT_FOUND', statusCode: 404 })
    return normalize(row)
  }

  async function getTranscript(id) {
    const row = rows.find((r) => r.uniqueid === id)
    if (!row) throw Object.assign(new Error('Call record not found.'), { code: 'NOT_FOUND', statusCode: 404 })
    return Array.isArray(row.transcript) ? row.transcript : []
  }

  async function getSummary(id) {
    const row = rows.find((r) => r.uniqueid === id)
    if (!row) throw Object.assign(new Error('Call record not found.'), { code: 'NOT_FOUND', statusCode: 404 })
    return typeof row.summary === 'string' ? row.summary : null
  }

  async function getAudio(id) {
    const row = rows.find((r) => r.uniqueid === id)
    if (!row) throw Object.assign(new Error('Call record not found.'), { code: 'NOT_FOUND', statusCode: 404 })
    return { bytes: Buffer.from('mock-audio'), contentType: 'audio/wav', note: 'synthetic audio payload' }
  }

  const supports = Object.freeze({ list: true, details: true, transcript: true, summary: true, audio: true, initiate: false, edit: false })

  return Object.freeze({ health, listRecent, getDetails, getTranscript, getSummary, getAudio, supports })
}
