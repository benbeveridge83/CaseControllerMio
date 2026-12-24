// Real PLAUD adapter — wraps the hosted PLAUD MCP server behind the same
// source-agnostic provider contract as the mock adapter. It maps MCP tool
// results (list_files / get_file / get_transcript / get_note) into the canonical
// recording shape. Audio is fetched from the short-lived download URL returned
// by get_file(include_downloads=true); the URL is never used as durable storage.

import { RECORDING_SOURCES, CALL_DIRECTION, normalizeRecording } from './providers.js'

function text(value) { return String(value == null ? '' : value).trim() }

// PLAUD reports durations inconsistently (seconds vs milliseconds). Values above
// a conservative ceiling are treated as milliseconds.
function normalizeDurationSec(value) {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  if (!Number.isFinite(n) || n < 0) return null
  return n > 24 * 3600 ? Math.round(n / 1000) : n
}

function firstDefined(obj, keys) {
  for (const key of keys) if (obj?.[key] !== undefined && obj?.[key] !== null) return obj[key]
  return undefined
}

export function mapPlaudFileToRaw(file = {}) {
  const sourceRecordingId = text(firstDefined(file, ['id', 'file_id', 'recording_id', 'recordId']))
  return {
    sourceRecordingId,
    title: text(firstDefined(file, ['name', 'title'])) || 'Untitled recording',
    startedAt: firstDefined(file, ['created_at', 'start_at', 'date', 'recorded_at', 'createdAt']) || null,
    durationSec: normalizeDurationSec(firstDefined(file, ['duration', 'duration_sec', 'durationSec', 'durationMs'])),
    direction: CALL_DIRECTION.IN_PERSON, // PLAUD is a conversation recorder, not a two-sided call
    transcriptStatus: file?.transcript === true || Array.isArray(file?.transcript) ? 'ready' : 'pending',
    summary: typeof file?.summary === 'string' ? file.summary : null,
    transcript: Array.isArray(file?.transcript) ? file.transcript : [],
    audioRef: firstDefined(file, ['presigned_url', 'download_url', 'audio_url', 'audioUrl']) || null,
    metadata: file && typeof file === 'object' ? file : {},
  }
}

function mapTranscriptSegments(transcript) {
  if (Array.isArray(transcript)) {
    return transcript.map((seg) => ({
      startSec: firstDefined(seg, ['startSec', 'start_sec', 'start']) ?? null,
      endSec: firstDefined(seg, ['endSec', 'end_sec', 'end']) ?? null,
      speaker: firstDefined(seg, ['speaker', 'speaker_label', 'speakerLabel']) ?? null,
      text: text(firstDefined(seg, ['text', 'content'])),
    }))
  }
  if (Array.isArray(transcript?.segments)) {
    return transcript.segments.map((seg) => ({
      startSec: firstDefined(seg, ['start', 'startSec', 'start_sec']) ?? null,
      endSec: firstDefined(seg, ['end', 'endSec', 'end_sec']) ?? null,
      speaker: seg?.speaker ?? null,
      text: text(seg?.text),
    }))
  }
  return []
}

export function createRealPlaudAdapter({ mcp, accountKey = 'plaud-personal', fetchImpl = fetch, now = () => new Date().toISOString() } = {}) {
  const normalize = (raw) => normalizeRecording(raw, { source: RECORDING_SOURCES.PLAUD, accountKey, now })

  async function listFilesRaw(args = {}) {
    const result = await mcp.listFiles(args)
    if (Array.isArray(result)) return result
    for (const key of ['files', 'items', 'recordings', 'results', 'data']) {
      if (Array.isArray(result?.[key])) return result[key]
    }
    return []
  }

  async function health() {
    try {
      const user = await mcp.getCurrentUser()
      return { ok: true, connected: true, account: user?.email || user?.name || user?.account_label || accountKey, note: 'Connected to PLAUD MCP' }
    } catch (e) {
      return { ok: false, connected: false, account: accountKey, message: e.message }
    }
  }

  async function listRecent({ after = null } = {}) {
    const files = await listFilesRaw({ space: 'personal' })
    let out = files.map((f) => normalize(mapPlaudFileToRaw(f)))
    if (after) out = out.filter((r) => (r.startedAt || '') > String(after))
    out.sort((a, b) => String(b.startedAt || '').localeCompare(String(a.startedAt || '')))
    return out
  }

  async function getDetails(id) {
    const file = await mcp.getFile(id, { include_downloads: false })
    return normalize(mapPlaudFileToRaw(file))
  }

  async function getTranscript(id) {
    const transcript = await mcp.getTranscript(id)
    return mapTranscriptSegments(transcript)
  }

  async function getSummary(id) {
    const note = await mcp.getNote(id)
    const summary = typeof note === 'string' ? note : (note?.summary || note?.note || note?.text || null)
    return typeof summary === 'string' ? summary : null
  }

  async function getAudio(id) {
    const file = await mcp.getFile(id, { include_downloads: true })
    const url = firstDefined(file, ['presigned_url', 'download_url', 'audio_url', 'audioUrl', 'content_url'])
    if (!url) throw Object.assign(new Error('Audio download is not available for this recording.'), { code: 'NOT_READY', statusCode: 409 })
    const res = await fetchImpl(String(url))
    if (!res.ok) throw Object.assign(new Error(`Audio download failed (${res.status}).`), { code: 'AUDIO_DOWNLOAD_FAILED', statusCode: 502 })
    const bytes = Buffer.from(await res.arrayBuffer())
    return { bytes, contentType: res.headers?.get?.('content-type') || 'audio/mp4' }
  }

  const supports = Object.freeze({ list: true, details: true, transcript: true, summary: true, audio: true, initiate: false, edit: false })

  return Object.freeze({ health, listRecent, getDetails, getTranscript, getSummary, getAudio, supports })
}
