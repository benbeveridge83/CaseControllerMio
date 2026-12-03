// Lightweight threshold alerting for Tyler e-filing server paths (SERVER ONLY).
// Turns a metrics counter into an actionable signal: when a named metric crosses
// a configured threshold, a single alert is emitted (with a cooldown to avoid
// spam). This is a pure, testable building block. A production deployment should
// sink alerts to a durable store/notification channel and evaluate them from a
// scheduled job rather than per request.
export function createTylerAlerter({
  thresholds = {},
  onAlert = console.error,
  now = () => Date.now(),
  cooldownMs = 5 * 60 * 1000,
} = {}) {
  if (typeof onAlert !== 'function') throw new Error('An alert sink function is required.')
  const lastFired = new Map()
  return {
    evaluate(name, count) {
      const key = String(name || '')
      if (!Object.prototype.hasOwnProperty.call(thresholds, key)) return null
      const limit = Number(thresholds[key])
      const value = Number(count)
      if (!Number.isFinite(limit) || !Number.isFinite(value) || value < limit) return null
      const nowMs = now()
      const last = lastFired.has(key) ? lastFired.get(key) : -Infinity
      if (nowMs - last < cooldownMs) return null
      lastFired.set(key, nowMs)
      const alert = Object.freeze({ name: key, count: value, threshold: limit, at: new Date(nowMs).toISOString() })
      try {
        onAlert(alert)
      } catch {
        // Alerting must never break the request path.
      }
      return alert
    },
  }
}
