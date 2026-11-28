import test from 'node:test'
import assert from 'node:assert/strict'
import { createTokenBucketRateLimiter } from '../lib/efiling/tylerRateLimit.js'

test('allows up to capacity then rejects until refill', () => {
  let now = 0
  const limiter = createTokenBucketRateLimiter({ capacity: 3, refillPerSecond: 1, now: () => now })
  assert.equal(limiter.allow('a').allowed, true)
  assert.equal(limiter.allow('a').allowed, true)
  assert.equal(limiter.allow('a').allowed, true)
  assert.equal(limiter.allow('a').allowed, false)
  now += 1000
  assert.equal(limiter.allow('a').allowed, true)
  assert.equal(limiter.allow('a').allowed, false)
})

test('buckets are independent per key', () => {
  const limiter = createTokenBucketRateLimiter({ capacity: 1, refillPerSecond: 1 })
  assert.equal(limiter.allow('a').allowed, true)
  assert.equal(limiter.allow('a').allowed, false)
  assert.equal(limiter.allow('b').allowed, true)
})

test('validates configuration', () => {
  assert.throws(() => createTokenBucketRateLimiter({ capacity: 0, refillPerSecond: 1 }), /capacity/)
  assert.throws(() => createTokenBucketRateLimiter({ capacity: 1, refillPerSecond: 0 }), /refill/)
})
