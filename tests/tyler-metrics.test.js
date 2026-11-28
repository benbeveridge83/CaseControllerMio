import test from 'node:test'
import assert from 'node:assert/strict'
import { createTylerMetrics } from '../lib/efiling/tylerMetrics.js'

test('counts named events and snapshots', () => {
  const m = createTylerMetrics()
  m.increment('submit_dry_run')
  m.increment('submit_dry_run')
  m.increment('callback_rejected')
  const s = m.snapshot()
  assert.equal(s.submit_dry_run, 2)
  assert.equal(s.callback_rejected, 1)
})

test('flush emits one metric line and resets counters', () => {
  const lines = []
  const m = createTylerMetrics({ log: (s) => lines.push(s) })
  m.increment('a', 3)
  m.flush()
  assert.equal(lines.length, 1)
  const parsed = JSON.parse(lines[0])
  assert.equal(parsed.level, 'metric')
  assert.equal(parsed.a, 3)
  assert.deepEqual(m.snapshot(), {})
})
