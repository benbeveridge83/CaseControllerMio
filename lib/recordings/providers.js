// Recording provider contract + shared normalization helpers.
//
// Provider adapters (PLAUD, Sangoma PBXact, and later in-matter microphone
// capture) implement this source-agnostic interface so the unified sync /
// dedupe / predict / archive pipeline never depends on a specific vendor shape.
// A recording's identity is always the stable (org, provider, account,
// sourceRecordingId) tuple — never a temporary provider download URL.

import { createHash } from 'node:crypto'

export const RECORDING_SOURCES = Object.freeze({
  PLAUD: 'plaud',
  SANGOMA: 'sangoma',
  MIO: 'mio',
})

export const RECORDING_STATUS = Object.freeze({
  PENDING: 'pending', // imported, awaiting attorney confirmation
  CONFIRMED: 'confirmed', // associated to a matter; archive queued
  ARCHIVING: 'archiving', // audio/transcript being written to OneDrive + Mio
  ARCHIVED: 'archived', // durable archive verified
  FAILED: 'failed', // processing/archive error (retryable)
  DISMISSED: 'dismissed', // unrelated/personal; minimal tombstone retained
  DEFERRED: 'deferred', // parked for later review
})

export const CALL_DIRECTION = Object.freeze({
  INBOUND: 'inbound',
  OUTBOUND: 'outbound',
  INTERNAL: 'internal',
  IN_PERSON: 'in_person',
  UNKNOWN: 'unknown',
})

// Practice departments. Communications are routed per department via Sangoma
// (Press 1 → Personal Injury DID 832-221-1998; Press 2 → Family Law existing
// routing) and the department is preserved on each recording so PI vs Family
// Law traffic can be reliably distinguished and access-scoped.
export const DEPARTMENTS = Object.freeze({
  PERSONAL_INJURY: 'personal_injury',
  FAMILY_LAW: 'family_law',
})
export const ALL_DEPARTMENTS = Object.freeze(Object.values(DEPARTMENTS))

// What kind of communication a recording is. Voicemail is a distinct channel
// (not a two-sided call), so it renders and counts separately in the dashboard.
export const CHANNELS = Object.freeze({
  CALL: 'call',
  VOICEMAIL: 'voicemail',
  IN_PERSON: 'in_person',
})

// How confident we are that a phone number belongs to a given person. A number
// obtained from the actual source (CDR `clid`/`src`/`dst`) is evidence, not
// proof of identity; an inferred correlation is labeled as such.
export const PHONE_PROVENANCE = Object.freeze({
  SOURCE: 'source',
  MATCHED: 'matched',
  USER: 'user',
  INFERRED: 'inferred',
  UNKNOWN: 'unknown',
})

// The interface every provider adapter exposes. Adapters are constructed with
// their own configuration and (when real auth is available) an injected
// transport, so they remain unit-testable against synthetic fixtures.
//   health()            -> { ok, connected, account?, message? }
//   listRecent({after}) -> RecordingRaw[]  (most recent first, paginated)
//   getDetails(id)      -> RecordingRaw     (metadata + transcript availability)
//   getTranscript(id)   -> Segment[]        (timestamped, speaker where known)
//   getSummary(id)      -> string           (AI/other summary, if any)
//   getAudio(id)        -> { bytes, contentType } or throws NOT_READY
//   supports            -> { list, details, transcript, summary, audio }
export const PROVIDER_CONTRACT = Object.freeze([
  'health',
  'listRecent',
  'getDetails',
  'getTranscript',
  'getSummary',
  'getAudio',
  'supports',
])

// Stable checksum for archival integrity + cross-source duplicate warnings.
export function sha256Hex(input = '') {
  return createHash('sha256').update(String(input ?? '')).digest('hex')
}

// Stable dedupe key. Never derived from an expiring provider URL.
export function recordingDedupeKey({ source, accountKey, sourceRecordingId } = {}) {
  const s = String(source || '').trim().toLowerCase()
  const a = String(accountKey || '').trim().toLowerCase()
  const id = String(sourceRecordingId || '').trim()
  if (!s || !a || !id) throw Object.assign(new Error('A recording identity requires source, accountKey, and sourceRecordingId.'), { code: 'REC_IDENTITY_INCOMPLETE' })
  return `${s}:${a}:${id}`
}


// Normalize a raw provider payload into the canonical recording shape consumed
// by the sync pipeline and the database. Phone numbers keep their provenance so
// the prediction engine and inbox can distinguish source evidence from guesses.
export function normalizeRecording(raw = {}, { source, accountKey, now = () => new Date().toISOString() } = {}) {
  if (!source || !accountKey) throw Object.assign(new Error('normalizeRecording requires source and accountKey.'), { code: 'REC_SOURCE_REQUIRED' })
  const sourceRecordingId = String(raw.sourceRecordingId || raw.id || raw.uniqueid || '').trim()
  if (!sourceRecordingId) throw Object.assign(new Error('A recording must carry a source recording id.'), { code: 'REC_SOURCE_ID_REQUIRED' })

  const startedAt = raw.startedAt || raw.calldate || raw.recordedAt || raw.date || null
  const durationSec = finiteNumber(raw.durationSec, raw.duration ?? raw.billsec)
  const direction = normalizeDirection(raw.direction || raw.callDirection || raw.type)

  const phones = []
  for (const p of Array.isArray(raw.phones) ? raw.phones : []) {
    phones.push({
      number: String(p.number || '').trim(),
      label: String(p.label || p.kind || '').trim() || null,
      provenance: PHONE_PROVENANCE[p.provenance] ? p.provenance : (p.provenance || PHONE_PROVENANCE.UNKNOWN),
    })
  }

  return {
    source: String(source).toLowerCase(),
    accountKey: String(accountKey),
    orgId: String(raw.orgId || 'beveridgelawfirm'),
    sourceRecordingId,
    linkedId: raw.linkedId || raw.linkedid || null,
    title: String(raw.title || raw.name || '').trim() || 'Untitled recording',
    startedAt,
    direction,
    durationSec,
    status: RECORDING_STATUS.PENDING,
    department: normalizeDepartment(raw.department),
    channel: normalizeChannel(raw.channel, raw.disposition),
    missed: raw.missed === true || String(raw.disposition || '').toUpperCase().includes('NO ANSWER'),
    disposition: raw.disposition || null,
    phones,
    transcriptStatus: raw.transcriptStatus || (Array.isArray(raw.transcript) ? 'ready' : 'pending'),
    summary: typeof raw.summary === 'string' ? raw.summary : null,
    transcript: Array.isArray(raw.transcript) ? raw.transcript.map(normalizeSegment) : [],
    audioRef: raw.audioRef || null, // provider-local reference, not durable storage
    checksum: raw.checksum || sha256Hex(`${source}:${sourceRecordingId}:${startedAt || ''}`),
    metadata: raw.metadata && typeof raw.metadata === 'object' ? raw.metadata : {},
    importedAt: now(),
  }
}

export function normalizeSegment(seg = {}) {
  return {
    startSec: finiteNumber(seg.startSec, seg.start),
    endSec: finiteNumber(seg.endSec, seg.end),
    speaker: typeof seg.speaker === 'string' ? seg.speaker : null,
    text: String(seg.text || '').trim(),
  }
}

function finiteNumber(...values) {
  for (const v of values) {
    if (v === null || v === undefined || v === '') continue
    const n = Number(v)
    if (Number.isFinite(n)) return n
  }
  return null
}

function normalizeDirection(value = '') {
  const v = String(value).trim().toLowerCase()
  if (v === 'in' || v === 'inbound') return CALL_DIRECTION.INBOUND
  if (v === 'out' || v === 'outbound') return CALL_DIRECTION.OUTBOUND
  if (v === 'internal') return CALL_DIRECTION.INTERNAL
  if (v === 'in_person' || v === 'in-person' || v === 'person') return CALL_DIRECTION.IN_PERSON
  return CALL_DIRECTION.UNKNOWN
}

function normalizeDepartment(value = '') {
  const v = String(value || '').trim().toLowerCase().replace(/[\s-]/g, '_')
  if (v === 'personal_injury' || v === 'pi') return DEPARTMENTS.PERSONAL_INJURY
  if (v === 'family_law' || v === 'family') return DEPARTMENTS.FAMILY_LAW
  return null
}

function normalizeChannel(channel = '', disposition = '') {
  const c = String(channel || '').trim().toLowerCase()
  if (c === 'voicemail' || c === 'vm' || String(disposition || '').toUpperCase().includes('VOICEMAIL')) return CHANNELS.VOICEMAIL
  if (c === 'in_person' || c === 'in-person') return CHANNELS.IN_PERSON
  return CHANNELS.CALL
}
