import test from 'node:test'
import assert from 'node:assert/strict'
import { createPlaudAdapter, mapPlaudFileToRecording, mapPlaudTranscriptToSegments } from '../lib/recordings/plaudAdapter.js'
import { CALL_DIRECTION } from '../lib/recordings/providers.js'

function fakeCli(handlers) {
  return {
    run: async (args) => (handlers[args[0]] || (() => ''))(args),
    runJson: async (args) => (handlers[args[0]] || (() => null))(args),
  }
}

test('mapPlaudFileToRecording maps fields and leaves caller number unknown', () => {
  const rec = mapPlaudFileToRecording({ id: 'p1', name: 'Intake', start_at: '2026-12-18T16:10:00Z', created_at: '2026-12-18T16:00:00Z', duration: 312 }, { accountKey: 'a', now: () => 'NOW' })
  assert.equal(rec.sourceRecordingId, 'p1')
  assert.equal(rec.title, 'Intake')
  assert.equal(rec.startedAt, '2026-12-18T16:10:00Z')
  assert.equal(rec.durationSec, 312)
  assert.equal(rec.direction, CALL_DIRECTION.IN_PERSON)
  assert.equal(rec.phones.length, 0)
})

test('mapPlaudTranscriptToSegments handles array, object, and text payloads', () => {
  assert.equal(mapPlaudTranscriptToSegments(null).length, 0)
  assert.deepEqual(mapPlaudTranscriptToSegments([{ start: 0, end: 8, speaker: 'A', text: 'hi' }]), [{ startSec: 0, endSec: 8, speaker: 'A', text: 'hi' }])
  assert.deepEqual(mapPlaudTranscriptToSegments({ segments: [{ start_sec: 1, end_sec: 2, text: 'x' }] }), [{ startSec: 1, endSec: 2, speaker: null, text: 'x' }])
  assert.deepEqual(mapPlaudTranscriptToSegments('plain text'), [{ startSec: null, endSec: null, speaker: null, text: 'plain text' }])
})

test('real adapter health reports connected from plaud me', async () => {
  const cli = fakeCli({ me: async () => ({ email: 'ben@example.test' }) })
  const adapter = createPlaudAdapter({ cli })
  const h = await adapter.health()
  assert.equal(h.connected, true)
  assert.equal(h.account, 'ben@example.test')
})

test('real adapter health reports not authenticated on CLI error', async () => {
  const cli = fakeCli({ me: async () => { throw new Error('AUTH_FAILED') } })
  const adapter = createPlaudAdapter({ cli })
  const h = await adapter.health()
  assert.equal(h.connected, false)
  assert.ok(h.error)
})

test('real adapter lists recent and retrieves transcript/summary/audio', async () => {
  const cli = fakeCli({
    files: async () => [{ id: 'p1', name: 'Meeting', created_at: '2026-12-18T16:00:00Z', duration: 60 }],
    transcript: async () => [{ start: 0, end: 5, speaker: 'A', text: 'hello' }],
    summary: async () => 'A meeting summary.',
    audio: async () => 'https://download.example/p1',
  })
  const adapter = createPlaudAdapter({ cli, now: () => 'NOW' })
  const list = await adapter.listRecent()
  assert.equal(list.length, 1)
  assert.equal(list[0].sourceRecordingId, 'p1')
  assert.deepEqual(await adapter.getTranscript('p1'), [{ startSec: 0, endSec: 5, speaker: 'A', text: 'hello' }])
  assert.equal(await adapter.getSummary('p1'), 'A meeting summary.')
  const audio = await adapter.getAudio('p1')
  assert.equal(audio.downloadUrl, 'https://download.example/p1')
  assert.ok(audio.expiresInSec)
})
