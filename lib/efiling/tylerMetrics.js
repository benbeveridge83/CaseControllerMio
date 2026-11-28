// Lightweight metrics for the Tyler e-filing server paths (SERVER ONLY).
//
// Counts named events and can flush a single structured metric line. This is a
// minimal counter, not a full metrics pipeline: no time-series store, dashboards
// or alerting. Those remain deployment concerns; this keeps the counter pure and
// testable so it can be swapped for a real metrics backend without changing callers.
export function createTylerMetrics({ log = console.log } = {}) {
  const counts = new Map()
  return {
    increment(name, by = 1) {
      const key = String(name || '')
      counts.set(key, (counts.get(key) || 0) + by)
    },
    snapshot() {
      return Object.freeze(Object.fromEntries(counts))
    },
    flush() {
      const snapshot = Object.fromEntries(counts)
      log(JSON.stringify({ level: 'metric', ...snapshot }))
      counts.clear()
    },
  }
}
