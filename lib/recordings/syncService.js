// Scheduled synchronization + duplicate prevention.
//
// Iterates each provider adapter (most-recent first), upserts through the store
// (which dedupes on the stable identity + unique constraint), and for each NEW
// recording runs semantic prediction, persists candidates, and generates task +
// billing suggestions. Duplicates are reported as `deduped` and never produce a
// second inbox row or a second notification.

import { predictMatterSemantic } from './semanticPrediction.js'
import { extractSuggestions, suggestBilling } from './suggestions.js'

export function createSyncService({ store, adapters = [], directory = [], contacts = [], complete = null }) {
  async function runSync({ after = null } = {}) {
    const summary = []
    for (const { provider, adapter } of adapters) {
      const recent = await adapter.listRecent({ after })
      let created = 0
      let deduped = 0
      for (const rec of recent) {
        const result = await store.upsertFromProvider(rec)
        if (!result.created) { deduped++; continue }
        created++
        const prediction = await predictMatterSemantic({ recording: rec, directory, contacts, complete })
        await store.saveCandidates(result.id, prediction.top)
        const tasks = extractSuggestions({ recording: rec, complete })
        const billing = suggestBilling({ recording: rec })
        await store.saveSuggestions(result.id, { tasks, billing })
      }
      summary.push({ provider, created, deduped, total: recent.length })
    }
    return { ok: true, summary }
  }

  return Object.freeze({ runSync })
}
