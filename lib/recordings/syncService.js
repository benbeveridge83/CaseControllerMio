// Scheduled synchronization + duplicate prevention.
//
// Iterates each provider adapter (most-recent first), upserts through the store
// (which dedupes on the stable identity + unique constraint), and for each NEW
// recording runs semantic prediction, persists candidates, and generates task +
// billing suggestions. Duplicates are reported as `deduped` and never produce a
// second inbox row or a second notification.

import { predictMatterSemantic } from './semanticPrediction.js'
import { extractSuggestions, suggestBilling } from './suggestions.js'

// Fetch transcript + summary for a recording when the adapter does not already
// include them inline (e.g. the real PLAUD CLI bridge). Mock adapters already
// carry transcript + summary on the recording, so this is a no-op for them.
async function enrichRecording(adapter, rec) {
  if ((rec.transcript || []).length) return rec
  try {
    const [transcript, summary] = await Promise.all([
      adapter.getTranscript(rec.sourceRecordingId).catch(() => []),
      adapter.getSummary(rec.sourceRecordingId).catch(() => null),
    ])
    return {
      ...rec,
      transcript: Array.isArray(transcript) ? transcript : [],
      summary: summary || rec.summary || null,
      transcriptStatus: (transcript && transcript.length) ? 'ready' : rec.transcriptStatus,
    }
  } catch { return rec }
}

export function createSyncService({ store, adapters = [], directory = [], contacts = [], complete = null }) {
  async function runSync({ after = null } = {}) {
    const summary = []
    for (const { provider, adapter, mode } of adapters) {
      // A real provider that is not connected must abort loudly — never fall back
      // to synthetic fixtures, which would silently fabricate recordings.
      if (mode === 'real') {
        const health = await adapter.health().catch(() => ({ connected: false, error: 'unreachable' }))
        if (!health.connected) {
          throw Object.assign(new Error(`Provider "${provider}" is not connected (${health.error || 'unreachable'}). Refusing to sync — no synthetic fallback.`), { code: 'PROVIDER_NOT_CONNECTED', statusCode: 502 })
        }
      }
      const recent = await adapter.listRecent({ after })
      let created = 0
      let deduped = 0
      for (const rec of recent) {
        const enriched = await enrichRecording(adapter, rec)
        const result = await store.upsertFromProvider(enriched)
        if (!result.created) { deduped++; continue }
        created++
        const prediction = await predictMatterSemantic({ recording: enriched, directory, contacts, complete })
        await store.saveCandidates(result.id, prediction.top)
        const tasks = extractSuggestions({ recording: enriched, complete })
        const billing = suggestBilling({ recording: enriched })
        await store.saveSuggestions(result.id, { tasks, billing })
      }
      summary.push({ provider, created, deduped, total: recent.length })
    }
    return { ok: true, summary }
  }

  return Object.freeze({ runSync })
}
