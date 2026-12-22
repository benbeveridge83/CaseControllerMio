import test from 'node:test'
import assert from 'node:assert/strict'
import { extractSuggestions, suggestBilling, dedupeSuggestions } from '../lib/recordings/suggestions.js'

test('extractSuggestions finds actionable sentences with deadlines', () => {
  const recording = { transcript: [
    { startSec: 0, endSec: 5, speaker: 'Client', text: 'Can you call me back tomorrow about the hearing?' },
    { startSec: 6, endSec: 12, speaker: 'Attorney', text: 'I will email the draft by 2026-12-30.' },
  ] }
  const out = extractSuggestions({ recording })
  assert.ok(out.length >= 2)
  const deadline = out.find((s) => s.suggestion.includes('email'))
  assert.equal(deadline.proposedDueDate, '2026-12-30')
  const tomorrow = out.find((s) => s.suggestion.includes('call'))
  assert.ok(tomorrow.proposedDueDate)
})

test('extractSuggestions ignores non-actionable sentences', () => {
  const recording = { transcript: [{ startSec: 0, endSec: 4, speaker: null, text: 'Milk, eggs, and bread.' }] }
  assert.equal(extractSuggestions({ recording }).length, 0)
})

test('suggestBilling returns a duration-based entry for review', () => {
  const billing = suggestBilling({ recording: { durationSec: 164, title: 'Call', direction: 'inbound' } })
  assert.ok(billing)
  assert.equal(billing.durationSec, 164)
  assert.ok(billing.durationMinutes > 0)
})

test('dedupeSuggestions removes duplicates and known titles', () => {
  const out = dedupeSuggestions([{ suggestion: 'Call Bob' }, { suggestion: 'Call Bob' }, { suggestion: 'Email draft' }], ['email draft'])
  assert.equal(out.length, 1)
  assert.equal(out[0].suggestion, 'Call Bob')
})
