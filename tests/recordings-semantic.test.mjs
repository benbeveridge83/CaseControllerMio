import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSemanticPrompt, extractJson, validateRankings, predictMatterSemantic } from '../lib/recordings/semanticPrediction.js'
import { SYNTHETIC_DIRECTORY, SYNTHETIC_CONTACTS } from '../lib/recordings/fixtures.js'
import { createSangomaAdapter } from '../lib/recordings/sangomaAdapter.js'

const dir = () => SYNTHETIC_DIRECTORY.map((m) => ({ ...m }))

test('extractJson tolerates markdown fences', () => {
  const json = extractJson('```json\n{"rankings":[],"unknown":true,"conflict":{"flagged":false}}\n```')
  assert.equal(json.unknown, true)
})

test('validateRankings drops unauthorized matter ids', () => {
  const out = validateRankings({ rankings: [{ matterId: 'm-alpha', confidence: 'high' }, { matterId: 'evil', confidence: 'high' }], unknown: false, conflict: { flagged: false } }, dir())
  assert.equal(out.candidates.length, 1)
  assert.equal(out.candidates[0].matterId, 'm-alpha')
})

test('predictMatterSemantic falls back to deterministic when no model', async () => {
  const adapter = createSangomaAdapter()
  const rec = (await adapter.listRecent()).find((r) => r.sourceRecordingId === 'sangoma-cdr-0001')
  const result = await predictMatterSemantic({ recording: rec, directory: dir(), contacts: SYNTHETIC_CONTACTS })
  assert.equal(result.modelApplied, false)
  assert.ok(result.top.some((c) => c.matterId === 'm-alpha'))
})

test('predictMatterSemantic applies and validates the model ranking', async () => {
  const adapter = createSangomaAdapter()
  const rec = (await adapter.listRecent()).find((r) => r.sourceRecordingId === 'sangoma-cdr-0002')
  const complete = async () => JSON.stringify({ rankings: [{ matterId: 'm-gamma', confidence: 'high', reasons: ['mentions cause number'], evidenceType: 'transcript', segmentTimestamps: [[0, 9]], conflict: false }], unknown: false, conflict: { flagged: false, detail: null } })
  const result = await predictMatterSemantic({ recording: rec, directory: dir(), contacts: SYNTHETIC_CONTACTS, complete })
  assert.equal(result.modelApplied, true)
  const gamma = result.top.find((c) => c.matterId === 'm-gamma')
  assert.equal(gamma.confidenceTier, 'high')
})

test('predictMatterSemantic swallows model errors and returns deterministic', async () => {
  const adapter = createSangomaAdapter()
  const rec = (await adapter.listRecent()).find((r) => r.sourceRecordingId === 'sangoma-cdr-0002')
  const result = await predictMatterSemantic({ recording: rec, directory: dir(), contacts: SYNTHETIC_CONTACTS, complete: async () => { throw new Error('boom') } })
  assert.equal(result.modelApplied, false)
  assert.equal(result.modelError, true)
  assert.ok(result.top.some((c) => c.matterId === 'm-gamma'))
})

test('buildSemanticPrompt embeds candidate ids and transcript only', () => {
  const { system, prompt } = buildSemanticPrompt({ recording: { transcript: [{ startSec: 0, endSec: 1, text: 'hello' }] }, candidates: [{ matterId: 'm-alpha', name: 'A' }] })
  assert.ok(system.includes('JSON only'))
  assert.ok(prompt.includes('m-alpha'))
  assert.ok(prompt.includes('hello'))
})
