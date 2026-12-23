// PLAUD provider adapter.
//
// REAL: bridges to the supported PLAUD CLI (`@plaud-ai/cli`) via an injected
// `cli` transport (see plaudCli.js). The CLI does browser OAuth (`plaud login`)
// and talks to https://platform.plaud.ai/developer/api; tokens live on the worker
// at ~/.plaud/tokens.json and are never stored by Mio. PLAUD is read-only and
// does not publish a caller number in ordinary metadata.
//
// MOCK: when no `cli` is provided (safe testing), returns the synthetic fixtures.

import { RECORDING_SOURCES, CALL_DIRECTION, normalizeRecording } from './providers.js'
import { syntheticPlaudRecordings } from './fixtures.js'

// Map a PLAUD recording record (`plaud files` / `plaud file`) to the canonical shape.
export function mapPlaudFileToRecording(f = {}, { accountKey, now } = {}) {
  return normalizeRecording({
    sourceRecordingId: String(f.id || '').trim(),
    title: f.name || 'Untitled recording',
    startedAt: f.start_at || f.created_at || null,
    durationSec: f.duration ?? null,
    direction: CALL_DIRECTION.IN_PERSON,
  }, { source: RECORDING_SOURCES.PLAUD, accountKey, now })
}

function normalizeSegmentLike(s = {}) {
  return {
    startSec: s.startSec ?? s.start_sec ?? s.start ?? null,
    endSec: s.endSec ?? s.end_sec ?? s.end ?? null,
    speaker: s.speaker ?? null,
    text: String(s.text ?? s.content ?? '').trim(),
  }
}

// Normalize a PLAUD transcript payload (`plaud transcript <id>`) into segments.
export function mapPlaudTranscriptToSegments(payload) {
  if (!payload) return []
  if (Array.isArray(payload)) return payload.map(normalizeSegmentLike)
  const list = payload.segments || payload.items || payload.transcript
  if (Array.isArray(list)) return list.map(normalizeSegmentLike)
  if (typeof payload === 'string') return [{ startSec: null, endSec: null, speaker: null, text: payload }]
  if (typeof payload.text === 'string') return [{ startSec: null, endSec: null, speaker: payload.speaker || null, text: payload.text }]
  return []
}

export function createPlaudAdapter({ accountKey = 'plaud-personal', cli = null, fixtures = null, now } = {}) {
  const real = Boolean(cli)
  const rows = (fixtures || syntheticPlaudRecordings()).map((r) => ({ ...r }))
  const normalizeMock = (r) => normalizeRecording(r, { source: RECORDING_SOURCES.PLAUD, accountKey, now })

  async function health() {
    if (!real) return { ok: true, connected: true, account: accountKey, note: 'mock adapter (no real PLAUD account accessed)' }
    try {
      const me = await cli.runJson(['me'])
      return { ok: true, connected: true, account: me?.email || me?.account || accountKey, note: null }
    } catch (e) {
      return { ok: false, connected: false, account: accountKey, error: e.message || 'Not authenticated — run `plaud login`.' }
    }
  }

  async function listRecent({ after } = {}) {
    if (!real) return rows.map(normalizeMock)
    const files = await cli.runJson(['files', '--page-size', '50'])
    const list = Array.isArray(files) ? files : (files?.files || files?.items || [])
    let out = list.map((f) => mapPlaudFileToRecording(f, { accountKey, now }))
    if (after) out = out.filter((r) => (r.startedAt || '') > String(after))
    return out
  }

  async function getDetails(id) {
    if (!real) {
      const row = rows.find((r) => r.id === id)
      if (!row) throw Object.assign(new Error('Recording not found.'), { code: 'NOT_FOUND', statusCode: 404 })
      return normalizeMock(row)
    }
    const f = await cli.runJson(['file', id])
    if (!f) throw Object.assign(new Error('Recording not found.'), { code: 'NOT_FOUND', statusCode: 404 })
    return mapPlaudFileToRecording(f, { accountKey, now })
  }

  async function getTranscript(id) {
    if (!real) {
      const row = rows.find((r) => r.id === id)
      if (!row) throw Object.assign(new Error('Recording not found.'), { code: 'NOT_FOUND', statusCode: 404 })
      return Array.isArray(row.transcript) ? row.transcript : []
    }
    const payload = await cli.runJson(['transcript', id])
    return mapPlaudTranscriptToSegments(payload)
  }

  async function getSummary(id) {
    if (!real) {
      const row = rows.find((r) => r.id === id)
      if (!row) throw Object.assign(new Error('Recording not found.'), { code: 'NOT_FOUND', statusCode: 404 })
      return typeof row.summary === 'string' ? row.summary : null
    }
    try { return await cli.run(['summary', id]) || null } catch { return null }
  }

  async function getAudio(id) {
    if (!real) {
      const row = rows.find((r) => r.id === id)
      if (!row) throw Object.assign(new Error('Recording not found.'), { code: 'NOT_FOUND', statusCode: 404 })
      return { bytes: Buffer.from('mock-audio'), contentType: 'audio/mp4', note: 'synthetic audio payload' }
    }
    const url = await cli.run(['audio', id])
    return { downloadUrl: url || null, contentType: 'audio/mp4', expiresInSec: 86400 }
  }

  const supports = Object.freeze({ list: true, details: true, transcript: true, summary: true, audio: true, initiate: false, edit: false })

  return Object.freeze({ health, listRecent, getDetails, getTranscript, getSummary, getAudio, supports })
}
