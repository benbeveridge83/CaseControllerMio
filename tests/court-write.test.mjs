import test from 'node:test'
import assert from 'node:assert/strict'
import { proposePartyChanges, applyApprovedChanges } from '../lib/court/partyWrite.js'
import { dedupeFilings, filingKey, filingMeta } from '../lib/court/filings.js'
import { createComputerUseAdapter } from '../lib/court/computerUseAdapter.js'

test('proposePartyChanges separates additions, updates, and conflicts', () => {
  const existing = [{ name: 'Jane Doe', role: 'Petitioner', attorney_name: 'Alice Attorney' }]
  const extracted = [
    { name: 'Jane Doe', role: 'Petitioner', attorney_name: 'Alice Attorney' },
    { name: 'John Smith', role: 'Respondent', attorney_name: 'Bob Counsel' },
    { name: 'Jane Doe', role: 'Respondent', attorney_name: 'Carol New' },
  ]
  const { additions, updates, conflicts } = proposePartyChanges(extracted, existing)
  assert.equal(additions.length, 1)
  assert.equal(additions[0].name, 'John Smith')
  assert.equal(updates.length, 1)
  assert.equal(updates[0].roleChanged, true)
  assert.equal(conflicts.length, 1)
})

test('applyApprovedChanges adds and updates without duplicating', () => {
  const existing = [{ name: 'Jane Doe', role: 'Petitioner', attorney_name: 'Alice Attorney' }]
  const next = applyApprovedChanges(existing, {
    additions: [{ name: 'John Smith', role: 'Respondent' }],
    updates: [{ existing: { name: 'Jane Doe' }, proposed: { role: 'Petitioner / Counter-Respondent', attorney_name: 'Alice Attorney' } }],
  })
  assert.equal(next.length, 2)
  const jane = next.find((p) => p.name === 'Jane Doe')
  assert.equal(jane.role, 'Petitioner / Counter-Respondent')
})

test('dedupeFilings keeps only unseen filings', () => {
  const existing = [{ documentKey: 'doc-1' }]
  const retrieved = [{ documentKey: 'doc-1' }, { documentKey: 'doc-2' }]
  const { fresh, duplicates } = dedupeFilings(retrieved, existing)
  assert.equal(fresh.length, 1)
  assert.equal(fresh[0].documentKey, 'doc-2')
  assert.equal(duplicates.length, 1)
})

test('filingMeta captures source metadata and retrieval timestamp', () => {
  const meta = filingMeta({ title: 'Answer', date: '2026-01-20', documentKey: 'k' }, { county: 'Brazoria', causeNumber: '123', matterId: 'm1' })
  assert.equal(meta.county, 'Brazoria')
  assert.equal(meta.title, 'Answer')
  assert.ok(meta.retrievedAt)
})

test('computer use adapter is gated until a portal is approved', async () => {
  const adapter = createComputerUseAdapter()
  await assert.rejects(adapter.retrieveDocket({ county: 'Brazoria' }), /not enabled yet/)
})

test('filingKey normalizes documentKey and title/date fallback', () => {
  assert.equal(filingKey({ documentKey: 'abc' }), 'abc')
  assert.equal(filingKey({ title: 'Petition', date: '2026-01-01' }), 'Petition:2026-01-01')
})
