import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeRecording, DEPARTMENTS, CHANNELS } from '../lib/recordings/providers.js'
import { createSangomaAdapter } from '../lib/recordings/sangomaAdapter.js'
import { SANGOMA_ROUTING } from '../lib/recordings/fixtures.js'
import { summarizeDepartment } from '../lib/recordings/store.js'
import { scopeFromMemberships, canAccessDepartment, canAccessAccounting, isFirmWide, assertDepartmentAccess, assertFirmWide, departmentForMatterType, FIRM_WIDE } from '../lib/recordings/access.js'

test('normalizeRecording derives department, channel, and missed', () => {
  const rec = normalizeRecording({ id: 'x', department: 'personal_injury', channel: 'voicemail', disposition: 'NO ANSWER' }, { source: 'sangoma', accountKey: 'a' })
  assert.equal(rec.department, DEPARTMENTS.PERSONAL_INJURY)
  assert.equal(rec.channel, CHANNELS.VOICEMAIL)
  assert.equal(rec.missed, true)
  assert.equal(rec.disposition, 'NO ANSWER')
})

test('Sangoma adapter maps DID routing to department (PI vs Family Law)', async () => {
  const adapter = createSangomaAdapter()
  const list = await adapter.listRecent()
  const pi = list.find((r) => r.sourceRecordingId === 'sangoma-pi-0001')
  const fam = list.find((r) => r.sourceRecordingId === 'sangoma-cdr-0001')
  assert.equal(pi.department, DEPARTMENTS.PERSONAL_INJURY)
  assert.equal(fam.department, DEPARTMENTS.FAMILY_LAW)
  assert.ok(Object.keys(SANGOMA_ROUTING).includes('8322211998'))
})

test('Sangoma adapter flags missed calls and voicemails', async () => {
  const adapter = createSangomaAdapter()
  const list = await adapter.listRecent()
  const missed = list.find((r) => r.sourceRecordingId === 'sangoma-pi-0002')
  const vm = list.find((r) => r.sourceRecordingId === 'sangoma-pi-0003')
  assert.equal(missed.missed, true)
  assert.equal(vm.channel, CHANNELS.VOICEMAIL)
})

test('summarizeDepartment splits calls, missed calls, voicemails, recordings, and leads', () => {
  const summary = summarizeDepartment([
    { channel: 'call', missed: false, status: 'confirmed', matterId: 'm1', transcriptStatus: 'ready' },
    { channel: 'call', missed: true, status: 'pending' },
    { channel: 'voicemail', status: 'pending' },
    { channel: 'voicemail', status: 'confirmed', matterId: 'm1' },
    { channel: 'call', missed: false, status: 'pending' },
  ])
  assert.equal(summary.counts.calls, 2)
  assert.equal(summary.counts.missedCalls, 1)
  assert.equal(summary.counts.voicemails, 2)
  assert.equal(summary.counts.recordings, 1)
  assert.equal(summary.counts.leads, 2) // pending voicemail + pending unassigned call
})

test('department scope: deny by default (no grants)', () => {
  assert.deepEqual(scopeFromMemberships([]), [])
  assert.deepEqual(scopeFromMemberships(null), [])
  assert.equal(canAccessDepartment([], 'personal_injury'), false)
  assert.equal(canAccessDepartment([], 'family_law'), false)
  assert.equal(canAccessAccounting([]), false)
})

test('department scope: explicit department grant restricts to that department', () => {
  const scope = scopeFromMemberships([{ department: 'personal_injury' }])
  assert.deepEqual(scope, ['personal_injury'])
  assert.equal(canAccessDepartment(scope, 'personal_injury'), true)
  assert.equal(canAccessDepartment(scope, 'family_law'), false)
  assert.equal(isFirmWide(scope), false)
  assert.equal(canAccessAccounting(scope), false)
})

test('department scope: firm-wide grant ("*") unlocks everything', () => {
  const scope = scopeFromMemberships([{ department: FIRM_WIDE }])
  assert.deepEqual(scope, [FIRM_WIDE])
  assert.equal(isFirmWide(scope), true)
  assert.equal(canAccessDepartment(scope, 'personal_injury'), true)
  assert.equal(canAccessDepartment(scope, 'family_law'), true)
  assert.equal(canAccessAccounting(scope), true)
})

test('assertDepartmentAccess throws 403 for a restricted user outside their department', async () => {
  const load = async () => [{ department: 'personal_injury' }]
  await assert.doesNotReject(() => assertDepartmentAccess({ user: { id: 'u1' }, department: 'personal_injury', loadMemberships: load }))
  await assert.rejects(() => assertDepartmentAccess({ user: { id: 'u1' }, department: 'family_law', loadMemberships: load }), /do not have access/)
})

test('departmentForMatterType maps matter types to departments', () => {
  assert.equal(departmentForMatterType('Personal Injury'), 'personal_injury')
  assert.equal(departmentForMatterType('Family Law'), 'family_law')
  assert.equal(departmentForMatterType('Probate'), null)
  assert.equal(departmentForMatterType(''), null)
})

test('summarizeDepartment splits incoming and outgoing calls', () => {
  const summary = summarizeDepartment([
    { channel: 'call', missed: false, direction: 'inbound' },
    { channel: 'call', missed: false, direction: 'outbound' },
    { channel: 'call', missed: false, direction: 'outbound' },
  ])
  assert.equal(summary.counts.incomingCalls, 1)
  assert.equal(summary.counts.outgoingCalls, 2)
})
