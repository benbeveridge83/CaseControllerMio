import test from 'node:test'
import assert from 'node:assert/strict'
import { createSyncService } from '../lib/recordings/syncService.js'
import { createPlaudAdapter } from '../lib/recordings/plaudAdapter.js'
import { SYNTHETIC_DIRECTORY, SYNTHETIC_CONTACTS } from '../lib/recordings/fixtures.js'

function fakeStore() {
  const seen = new Set()
  const calls = []
  return {
    calls,
    async upsertFromProvider(rec) {
      const key = `${rec.source}:${rec.sourceRecordingId}`
      if (seen.has(key)) { calls.push(['dedupe', key]); return { id: key, created: false } }
      seen.add(key)
      calls.push(['create', key])
      return { id: key, created: true }
    },
    async saveCandidates(id, top) { calls.push(['candidates', id, top.length]) },
    async saveSuggestions(id, payload) { calls.push(['suggestions', id, (payload.tasks || []).length]) },
  }
}

test('runSync dedupes re-imports and predicts/suggests only for new recordings', async () => {
  const store = fakeStore()
  const service = createSyncService({ store, adapters: [{ provider: 'plaud', adapter: createPlaudAdapter() }], directory: SYNTHETIC_DIRECTORY, contacts: SYNTHETIC_CONTACTS })
  const first = await service.runSync()
  assert.equal(first.summary[0].created, 3)
  assert.equal(first.summary[0].deduped, 0)
  const second = await service.runSync()
  assert.equal(second.summary[0].created, 0)
  assert.equal(second.summary[0].deduped, 3)
  assert.equal(store.calls.filter((c) => c[0] === 'dedupe').length, 3)
})

test('runSync persists candidates and suggestions for new recordings', async () => {
  const store = fakeStore()
  const service = createSyncService({ store, adapters: [{ provider: 'plaud', adapter: createPlaudAdapter() }], directory: SYNTHETIC_DIRECTORY, contacts: SYNTHETIC_CONTACTS })
  await service.runSync()
  assert.ok(store.calls.some((c) => c[0] === 'candidates'))
  assert.ok(store.calls.some((c) => c[0] === 'suggestions'))
})

test('real-mode provider that is disconnected aborts sync (no silent fallback)', async () => {
  const adapter = {
    async health() { return { connected: false, error: 'not authenticated' } },
    async listRecent() { throw new Error('should not be called') },
  }
  const service = createSyncService({ store: fakeStore(), adapters: [{ provider: 'plaud', adapter, mode: 'real' }], directory: SYNTHETIC_DIRECTORY, contacts: SYNTHETIC_CONTACTS })
  await assert.rejects(() => service.runSync(), /not connected/i)
})

test('real-mode provider that is connected runs normally', async () => {
  const store = fakeStore()
  const adapter = {
    async health() { return { connected: true } },
    async listRecent() { return [] },
  }
  const service = createSyncService({ store, adapters: [{ provider: 'plaud', adapter, mode: 'real' }], directory: SYNTHETIC_DIRECTORY, contacts: SYNTHETIC_CONTACTS })
  const r = await service.runSync()
  assert.equal(r.summary[0].created, 0)
  assert.equal(r.summary[0].deduped, 0)
})
