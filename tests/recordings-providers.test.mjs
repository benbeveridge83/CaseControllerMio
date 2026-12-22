import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeRecording, recordingDedupeKey, sha256Hex, CALL_DIRECTION, PHONE_PROVENANCE } from '../lib/recordings/providers.js'
import { createPlaudAdapter } from '../lib/recordings/plaudAdapter.js'
import { createSangomaAdapter } from '../lib/recordings/sangomaAdapter.js'
import { syntheticPlaudRecordings, syntheticSangomaRecordings } from '../lib/recordings/fixtures.js'

test('recordingDedupeKey is a stable source/account/id tuple', () => {
  assert.equal(recordingDedupeKey({ source: 'plaud', accountKey: 'Personal', sourceRecordingId: 'abc' }), 'plaud:personal:abc')
  assert.throws(() => recordingDedupeKey({ source: 'plaud' }), /identity/)
})

test('normalizeRecording requires source + id and fills defaults', () => {
  const rec = normalizeRecording({ id: 'x', name: 'Hi', recordedAt: '2026-12-18T00:00:00Z' }, { source: 'plaud', accountKey: 'a', now: () => 'NOW' })
  assert.equal(rec.source, 'plaud')
  assert.equal(rec.sourceRecordingId, 'x')
  assert.equal(rec.title, 'Hi')
  assert.equal(rec.status, 'pending')
  assert.equal(rec.importedAt, 'NOW')
  assert.ok(rec.checksum)
})

test('PLAUD adapter lists recordings without a caller number (Unknown)', async () => {
  const adapter = createPlaudAdapter({ now: () => 'NOW' })
  const list = await adapter.listRecent()
  assert.equal(list.length, syntheticPlaudRecordings().length)
  assert.ok(list.every((r) => r.source === 'plaud' && r.phones.length === 0))
  const d = await adapter.getDetails('plaud-0001')
  assert.equal(d.direction, CALL_DIRECTION.IN_PERSON)
  assert.equal(adapter.supports.initiate, false)
})

test('Sangoma adapter maps CDR fields and keeps caller ID as evidence', async () => {
  const adapter = createSangomaAdapter({ now: () => 'NOW' })
  const list = await adapter.listRecent()
  assert.equal(list.length, syntheticSangomaRecordings().length)
  const cdr = list.find((r) => r.sourceRecordingId === 'sangoma-cdr-0001')
  assert.ok(cdr.phones.some((p) => p.number === '15125550101' && p.provenance === PHONE_PROVENANCE.SOURCE))
  assert.equal(cdr.direction, CALL_DIRECTION.INBOUND)
  assert.equal(cdr.linkedId, 'sangoma-link-0001')
})

test('sha256Hex is deterministic', () => {
  assert.equal(sha256Hex('a'), sha256Hex('a'))
  assert.notEqual(sha256Hex('a'), sha256Hex('b'))
})
