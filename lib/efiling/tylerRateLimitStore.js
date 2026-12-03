// Shared-store token-bucket rate limiter for Tyler e-filing endpoints (SERVER ONLY).
// Backs the same policy as createTokenBucketRateLimiter with an atomic Postgres
// token bucket (mio_efiling_rate_limit_v1) so limits hold across Vercel instances.
// Fail-closed: an unavailable store surfaces as a rejection, never as an allow.
import { createTokenBucketRateLimiter } from './tylerRateLimit.js'

export const TYLER_CALLBACK_RATE_LIMIT = Object.freeze({ capacity: 60, refillPerSecond: 1 })

export function createSupabaseTokenBucketRateLimiter({
  serviceClient,
  capacity,
  refillPerSecond,
  now = () => Date.now(),
} = {}) {
  if (!serviceClient?.rpc) throw new Error('A Supabase client with rpc is required.')
  if (!Number.isInteger(capacity) || capacity <= 0) throw new Error('A positive integer bucket capacity is required.')
  if (typeof refillPerSecond !== 'number' || !(refillPerSecond > 0)) throw new Error('A positive refill rate is required.')
  return {
    async allow(key) {
      const { data, error } = await serviceClient.rpc('mio_efiling_rate_limit_v1', {
        p_key: String(key || 'unknown'),
        p_capacity: capacity,
        p_refill_per_second: refillPerSecond,
        p_now_ms: now(),
      })
      if (error || !data) throw new Error(error?.message || 'Rate limit store unavailable.')
      return Object.freeze({
        allowed: data.allowed === true,
        remaining: Number.isFinite(data.remaining) ? data.remaining : 0,
        retryAfterMs: Number.isFinite(data.retry_after_ms) ? data.retry_after_ms : 1000,
      })
    },
  }
}

/**
 * Select the callback rate limiter for a deployment. Uses the shared store only
 * when a Supabase client is present AND the store is explicitly opted in
 * (TYLER_EFM_RATE_LIMIT_STORE=supabase); otherwise the single-instance in-memory
 * limiter (fallback) is used. Keeping the in-memory limiter as the fallback means
 * an unconfigured store never makes rate limiting forget prior requests.
 */
export function createTylerCallbackRateLimiter({
  serviceClient,
  env = process.env,
  fallback = null,
  now = () => Date.now(),
} = {}) {
  const { capacity, refillPerSecond } = TYLER_CALLBACK_RATE_LIMIT
  if (env.TYLER_EFM_RATE_LIMIT_STORE === 'supabase' && serviceClient?.rpc) {
    return createSupabaseTokenBucketRateLimiter({ serviceClient, capacity, refillPerSecond, now })
  }
  if (fallback && typeof fallback.allow === 'function') return fallback
  return createTokenBucketRateLimiter({ capacity, refillPerSecond, now })
}
