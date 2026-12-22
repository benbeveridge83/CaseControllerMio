import test from 'node:test'
import assert from 'node:assert/strict'
import { createArchiveService } from '../lib/recordings/archive.js'

function fakeGraph(calls) {
  return {
    async findDriveItemByPath({ folderPath }) { calls.push(['find', folderPath]); return { data: { id: 'id-' + folderPath } } },
    async createDriveFolder({ parentId, name }) { calls.push(['mkdir', parentId, name]); return { data: { id: 'id-' + name } } },
    async uploadDriveItem({ fileName, content }) { calls.push(['upload', fileName]); return { data: { id: 'item-' + fileName } } },
  }
}

test('archiveRecording uploads audio, transcript JSON, transcript txt, and summary', async () => {
  const calls = []
  const service = createArchiveService({ loadToken: async () => ({ accessToken: 't' }), graphImpl: fakeGraph(calls) })
  const result = await service.archiveRecording({
    matterName: 'Family Law - 24-FL-1001',
    recording: { sourceRecordingId: 'p1', startedAt: '2026-12-18T16:10:00.000Z', source: 'plaud' },
    audioBytes: Buffer.from('audio'),
    audioContentType: 'audio/mp4',
    transcriptSegments: [{ startSec: 0, endSec: 8, speaker: 'Attorney', text: 'Hello' }],
    summary: 'Intake discussion',
  })
  assert.ok(result.folderId)
  assert.ok(result.audioItemId)
  assert.ok(result.audioChecksum)
  assert.ok(result.transcriptJsonItemId)
  assert.ok(result.transcriptTxtItemId)
  assert.ok(result.summaryItemId)
  const uploaded = calls.filter((c) => c[0] === 'upload').map((c) => c[1])
  assert.equal(uploaded.length, 4)
  assert.ok(uploaded.some((n) => n.includes('transcript.json')))
  assert.ok(uploaded.some((n) => n.includes('summary.txt')))
})

test('archiveRecording fails closed when no Microsoft token', async () => {
  const service = createArchiveService({ loadToken: async () => null, graphImpl: fakeGraph([]) })
  await assert.rejects(
    () => service.archiveRecording({ matterName: 'X', recording: { sourceRecordingId: 'p1' } }),
    /Connect Outlook/,
  )
})
