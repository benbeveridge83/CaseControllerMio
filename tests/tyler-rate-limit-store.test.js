import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createSupabaseTokenBucketRateLimiter,
  createTylerCallbackRateLimiter,
} from '../lib/efiling/tylerRateLimitStore.js'

test('shared-store limiter forwards the bucket parameters to the RPC', async () => {
  let now = 1000
  const calls = []
  const rpc = async (name, args) => {
    calls.push({ name, args })
    return { data: { allowed: true, remaining: 59, retry_after_ms: 0 }, error: null }
  }
  const limiter = createSupabaseTokenBucketRateLimiter({
    serviceClient: { rpc },
    capacity: 60,
    refillPerSecond: 1,
    now: () => now,
  })
  const res = await limiter.allow('1.2.3.4')
  assert.equal(res.allowed, true)
  assert.equal(res.remaining, 59)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].name, 'mio_efiling_rate_limit_v1')
  assert.equal(calls[0].args.p_key, '1.2.3.4')
  assert.equal(calls[0].args.p_capacity, 60)
  assert.equal(calls[0].args.p_refill_per_second, 1)
  assert.equal(calls[0].args.p_now_ms, 1000)
})

test('shared-store limiter surfaces RPC errors as a rejection (fail closed)', async () => {
  const rpc = async () => ({ data: null, error: { message: 'store down' } })
  const limiter = createSupabaseTokenBucketRateLimiter({ serviceClient: { rpc }, capacity: 60, refillPerSecond: 1 })
  await assert.rejects(() => limiter.allow('k'), /store down/)
})

test('factory prefers the shared store only when explicitly opted in', () => {
  const fallback = { allow() { return { allowed: true, remaining: 1, retryAfterMs: 0 } } }
  const rpc = async () => ({ data: { allowed: true, remaining: 1, retry_after_ms: 0 }, error: null })
  const serviceClient = { rpc }

  const fromStore = createTylerCallbackRateLimiter({ serviceClient, env: { TYLER_EFM_RATE_LIMIT_STORE: 'supabase' }, fallback })
  assert.notEqual(fromStore, fallback)
  assert.equal(typeof fromStore.allow, 'function')

  // No opt-in flag -> in-memory fallback.
  assert.equal(createTylerCallbackRateLimiter({ serviceClient, env: {}, fallback }), fallback)
  // Opted in but no client -> fallback, never a broken limiter.
  assert.equal(createTylerCallbackRateLimiter({ serviceClient: null, env: { TYLER_EFM_RATE_LIMIT_STORE: 'supabase' }, fallback }), fallback)
})

test('shared-store limiter validates configuration', () => {
  assert.throws(() => createSupabaseTokenBucketRateLimiter({}), /rpc/)
  assert.throws(() => createSupabaseTokenBucketRateLimiter({ serviceClient: { rpc: async () => ({}) }, capacity: 0, refillPerSecond: 1 }), /capacity/)
  assert.throws(() => createSupabaseTokenBucketRateLimiter({ serviceClient: { rpc: async () => ({}) }, capacity: 1, refillPerSecond: 0 }), /refill/)
})
