import test from 'node:test'
import assert from 'node:assert/strict'
import { createTylerAlerter } from '../lib/efiling/tylerAlerting.js'

test('emits one alert per threshold breach with a cooldown', () => {
  let now = 0
  const alerts = []
  const alerter = createTylerAlerter({
    thresholds: { rejected: 3 },
    onAlert: (a) => alerts.push(a),
    now: () => now,
    cooldownMs: 1000,
  })
  assert.equal(alerter.evaluate('rejected', 2), null)
  const first = alerter.evaluate('rejected', 3)
  assert.equal(first.name, 'rejected')
  assert.equal(first.count, 3)
  assert.equal(first.threshold, 3)
  assert.equal(alerts.length, 1)
  assert.equal(alerter.evaluate('rejected', 5), null) // within cooldown
  now += 1000
  const second = alerter.evaluate('rejected', 4)
  assert.equal(second.name, 'rejected')
  assert.equal(alerts.length, 2)
})

test('ignores unconfigured metrics and below-threshold counts', () => {
  const alerts = []
  const alerter = createTylerAlerter({ thresholds: { known: 2 }, onAlert: (a) => alerts.push(a) })
  assert.equal(alerter.evaluate('unknown', 100), null)
  assert.equal(alerter.evaluate('known', 1), null)
  assert.equal(alerts.length, 0)
})

test('alerting never throws even when the sink throws', () => {
  const alerter = createTylerAlerter({ thresholds: { x: 1 }, onAlert: () => { throw new Error('sink') } })
  assert.equal(alerter.evaluate('x', 1).name, 'x')
})
