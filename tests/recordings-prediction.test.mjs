import test from 'node:test'
import assert from 'node:assert/strict'
import { predictMatter, normalizeCause, nameVariants, CONFIDENCE_TIER } from '../lib/recordings/prediction.js'
import { normalizeRecording } from '../lib/recordings/providers.js'
import { createSangomaAdapter } from '../lib/recordings/sangomaAdapter.js'
import { createPlaudAdapter } from '../lib/recordings/plaudAdapter.js'
import { SYNTHETIC_DIRECTORY, SYNTHETIC_CONTACTS } from '../lib/recordings/fixtures.js'

const dir = () => SYNTHETIC_DIRECTORY.map((m) => ({ ...m }))
const contacts = () => SYNTHETIC_CONTACTS.map((c) => ({ ...c }))

test('normalizeCause canonicalizes a cause number', () => {
  assert.equal(normalizeCause('24-FL-1001'), '24-FL-1001')
  assert.equal(normalizeCause('24 fl 1001'), '24-FL-1001')
})

test('nameVariants yields full name plus tokens', () => {
  const v = nameVariants('Alice Hernandez')
  assert.ok(v.includes('alice hernandez'))
  assert.ok(v.includes('alice'))
  assert.ok(v.includes('hernandez'))
})

test('cause-number match identifies a matter even with no useful caller ID', async () => {
  const adapter = createSangomaAdapter()
  const rec = (await adapter.listRecent()).find((r) => r.sourceRecordingId === 'sangoma-cdr-0002')
  const result = predictMatter({ recording: rec, directory: dir(), contacts: contacts() })
  assert.equal(result.unknown.flagged, false)
  const gamma = result.top.find((c) => c.matterId === 'm-gamma')
  assert.ok(gamma)
  assert.equal(gamma.confidenceTier, CONFIDENCE_TIER.HIGH)
  assert.ok(gamma.evidence.some((e) => e.type === 'cause_number'))
  assert.ok(result.unresolvedParticipants.some((p) => p.number === '0000000000'))
})

test('one client with multiple matters yields multiple candidates (phone + transcript)', async () => {
  const adapter = createSangomaAdapter()
  const rec = (await adapter.listRecent()).find((r) => r.sourceRecordingId === 'sangoma-cdr-0001')
  const result = predictMatter({ recording: rec, directory: dir(), contacts: contacts() })
  const alpha = result.top.find((c) => c.matterId === 'm-alpha')
  const beta = result.top.find((c) => c.matterId === 'm-beta')
  assert.ok(alpha && beta)
  assert.equal(alpha.confidenceTier, CONFIDENCE_TIER.HIGH)
  assert.equal(beta.confidenceTier, CONFIDENCE_TIER.HIGH)
})

test('shared opposing counsel resolves to the matter named by the cause number', async () => {
  const adapter = createPlaudAdapter()
  const rec = (await adapter.listRecent()).find((r) => r.sourceRecordingId === 'plaud-0002')
  const result = predictMatter({ recording: rec, directory: dir(), contacts: contacts() })
  const delta = result.top.find((c) => c.matterId === 'm-delta')
  const alpha = result.top.find((c) => c.matterId === 'm-alpha')
  assert.ok(delta && alpha) // "Dana Whitfield" appears on both matters
  assert.equal(delta.confidenceTier, CONFIDENCE_TIER.HIGH) // cause number 24-FL-4404
  assert.equal(alpha.confidenceTier, CONFIDENCE_TIER.MEDIUM) // name mention only
})

test('phone + name match ranks high and resolves the contact', async () => {
  const adapter = createSangomaAdapter()
  const rec = (await adapter.listRecent()).find((r) => r.sourceRecordingId === 'sangoma-cdr-0003')
  const result = predictMatter({ recording: rec, directory: dir(), contacts: contacts() })
  const delta = result.top.find((c) => c.matterId === 'm-delta')
  assert.ok(delta)
  assert.equal(delta.confidenceTier, CONFIDENCE_TIER.HIGH)
  assert.ok(delta.evidence.some((e) => e.type === 'phone' && e.contactId === 'c-miguel'))
})

test('personal/non-case recording yields an unknown outcome', async () => {
  const adapter = createPlaudAdapter()
  const rec = (await adapter.listRecent()).find((r) => r.sourceRecordingId === 'plaud-0003')
  const result = predictMatter({ recording: rec, directory: dir(), contacts: contacts() })
  assert.equal(result.unknown.flagged, true)
  assert.equal(result.top.length, 0)
})

test('metadata/transcript disagreement is flagged', () => {
  const recording = {
    dedupeKey: 'sangoma:pbxact-main:disagree',
    phones: [{ number: '15125550101', provenance: 'source', label: 'caller' }],
    transcript: [{ startSec: 0, endSec: 5, text: 'This is about cause number 24-PI-3303.' }],
  }
  const result = predictMatter({ recording, directory: dir(), contacts: contacts() })
  assert.equal(result.conflict.flagged, true)
  assert.ok(result.top.some((c) => c.matterId === 'm-gamma')) // transcript cause number
})

test('validated ids only: no candidate is fabricated', () => {
  const result = predictMatter({ recording: { dedupeKey: 'x', phones: [], transcript: [{ startSec: 0, endSec: 2, text: 'Nothing to match.' }] }, directory: dir(), contacts: contacts() })
  assert.equal(result.top.length, 0)
  assert.equal(result.unknown.flagged, true)
})
