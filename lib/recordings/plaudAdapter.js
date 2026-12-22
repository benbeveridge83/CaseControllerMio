// PLAUD provider adapter (mock).
//
// PLAUD's MCP/CLI is read-oriented: it lists the user's recordings, returns
// their transcript and summary, and issues a temporary audio download link. It
// cannot initiate recordings or edit transcripts, and it does not publish a
// caller number in ordinary metadata. This mock implements the provider
// contract against synthetic fixtures so the pipeline can be tested end-to-end
// without credentials; the real transport (MCP/CLI) is injected later.

import { RECORDING_SOURCES, normalizeRecording } from './providers.js'
import { syntheticPlaudRecordings } from './fixtures.js'

export function createPlaudAdapter({ accountKey = 'plaud-personal', fixtures = null, now } = {}) {
  const rows = (fixtures || syntheticPlaudRecordings()).map((r) => ({ ...r }))
  const normalize = (r) => normalizeRecording(r, { source: RECORDING_SOURCES.PLAUD, accountKey, now })

  async function health() {
    return { ok: true, connected: true, account: accountKey, note: 'mock adapter (no real PLAUD account accessed)' }
  }

  async function listRecent({ after } = {}) {
    let out = rows.map(normalize)
    if (after) out = out.filter((r) => (r.startedAt || '') > String(after))
    out.sort((a, b) => String(b.startedAt || '').localeCompare(String(a.startedAt || '')))
    return out
  }

  async function getDetails(id) {
    const row = rows.find((r) => r.id === id)
    if (!row) throw Object.assign(new Error('Recording not found.'), { code: 'NOT_FOUND', statusCode: 404 })
    return normalize(row)
  }

  async function getTranscript(id) {
    const row = rows.find((r) => r.id === id)
    if (!row) throw Object.assign(new Error('Recording not found.'), { code: 'NOT_FOUND', statusCode: 404 })
    return Array.isArray(row.transcript) ? row.transcript : []
  }

  async function getSummary(id) {
    const row = rows.find((r) => r.id === id)
    if (!row) throw Object.assign(new Error('Recording not found.'), { code: 'NOT_FOUND', statusCode: 404 })
    return typeof row.summary === 'string' ? row.summary : null
  }

  async function getAudio(id) {
    const row = rows.find((r) => r.id === id)
    if (!row) throw Object.assign(new Error('Recording not found.'), { code: 'NOT_FOUND', statusCode: 404 })
    // Synthetic audio: a tiny placeholder payload; real audio arrives via a
    // short-lived provider link and is never used as durable storage.
    return { bytes: Buffer.from('mock-audio'), contentType: 'audio/mp4', note: 'synthetic audio payload' }
  }

  const supports = Object.freeze({ list: true, details: true, transcript: true, summary: true, audio: true, initiate: false, edit: false })

  return Object.freeze({ health, listRecent, getDetails, getTranscript, getSummary, getAudio, supports })
}
