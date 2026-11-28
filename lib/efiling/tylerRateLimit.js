// Token-bucket rate limiter for the Tyler e-filing server endpoints (SERVER ONLY).
//
// In-memory and best-effort for a single Vercel instance. A production rollout
// must back this with a shared store (Supabase/Redis) to get cross-instance
// limits; keeping the check here as a pure, testable helper means the policy can
// move to a shared store without changing callers.
export function createTokenBucketRateLimiter({ capacity, refillPerSecond, now = () => Date.now() } = {}) {
  if (!Number.isInteger(capacity) || capacity <= 0) throw new Error('A positive integer bucket capacity is required.')
  if (typeof refillPerSecond !== 'number' || !(refillPerSecond > 0)) throw new Error('A positive refill rate is required.')
  const buckets = new Map()
  return {
    allow(key) {
      const keyText = String(key || '')
      const nowMs = now()
      const bucket = buckets.get(keyText) || { tokens: capacity, last: nowMs }
      const elapsed = (nowMs - bucket.last) / 1000
      bucket.tokens = Math.min(capacity, bucket.tokens + elapsed * refillPerSecond)
      bucket.last = nowMs
      if (bucket.tokens >= 1) {
        bucket.tokens -= 1
        buckets.set(keyText, bucket)
        return Object.freeze({ allowed: true, remaining: Math.floor(bucket.tokens) })
      }
      buckets.set(keyText, bucket)
      return Object.freeze({ allowed: false, retryAfterMs: Math.max(1000, Math.ceil((1 - bucket.tokens) / refillPerSecond * 1000)) })
    },
  }
}
