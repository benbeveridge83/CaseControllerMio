import test from 'node:test'
import assert from 'node:assert/strict'
import { mapRecordingToRow, transitionStatus, mapRecordingRow, createRecordingStore } from '../lib/recordings/store.js'
import { RECORDING_STATUS } from '../lib/recordings/providers.js'

test('transitionStatus enforces the confirmation/dismissal state machine', () => {
  assert.equal(transitionStatus('pending', 'confirm'), 'confirmed')
  assert.equal(transitionStatus('deferred', 'confirm'), 'confirmed')
  assert.equal(transitionStatus('failed', 'confirm'), 'confirmed')
  assert.equal(transitionStatus('pending', 'dismiss'), 'dismissed')
  assert.equal(transitionStatus('pending', 'defer'), 'deferred')
  assert.equal(transitionStatus('confirmed', 'archive_start'), 'archiving')
  assert.equal(transitionStatus('archiving', 'archive_done'), 'archived')
  assert.equal(transitionStatus('confirmed', 'dismiss'), null)
  assert.equal(transitionStatus('archived', 'confirm'), null)
  assert.equal(transitionStatus('pending', 'bogus'), null)
})

test('mapRecordingToRow flattens segments into a searchable transcript index', () => {
  const row = mapRecordingToRow({
    orgId: 'beveridgelawfirm', source: 'sangoma', accountKey: 'pbxact-main',
    sourceRecordingId: 'cdr-1', startedAt: '2026-12-18T00:00:00Z', durationSec: 10,
    transcript: [{ text: 'hello' }, { text: 'world' }],
  })
  assert.equal(row.provider, 'sangoma')
  assert.equal(row.transcript_text, 'hello\nworld')
  assert.equal(row.status, RECORDING_STATUS.PENDING)
})

test('mapRecordingRow translates snake_case columns to camelCase', () => {
  const rec = mapRecordingRow({ id: 'r1', org_id: 'o', provider: 'plaud', account_key: 'a', source_recording_id: 's', matter_id: 'm', transcript_status: 'ready' })
  assert.equal(rec.id, 'r1')
  assert.equal(rec.matterId, 'm')
  assert.equal(rec.transcriptStatus, 'ready')
})

test('store dedupes provider records and returns created=false on re-import', async () => {
  const inserted = []
  const fake = {
    from(table) {
      if (table !== 'mio_recordings') throw new Error('unexpected table ' + table)
      return {
        select() {
          return { eq: () => ({ maybeSingle: async () => (inserted.length ? { data: { id: 'existing', status: 'pending' }, error: null } : { data: null, error: null }) }) }
        },
        insert(row) {
          inserted.push(row)
          return { select: () => ({ single: async () => ({ data: { id: 'new-' + inserted.length }, error: null }) }) }
        },
      }
    },
  }
  const store = createRecordingStore({ url: 'https://x.supabase.co', serviceKey: 'k', supabase: fake })
  const rec = { source: 'plaud', accountKey: 'a', sourceRecordingId: 'p1', title: 'T', transcript: [] }
  const first = await store.upsertFromProvider(rec)
  assert.equal(first.created, true)
  const second = await store.upsertFromProvider(rec)
  assert.equal(second.created, false)
  assert.equal(inserted.length, 1)
})
