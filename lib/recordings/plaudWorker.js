// PLAUD worker HTTP client.
//
// Mio (on Vercel) reaches the persistent PLAUD worker over HTTPS using a shared
// secret, instead of shelling out to a local CLI. This client implements the same
// `run`/`runJson` interface the adapter expects, so the adapter is unchanged and
// works with either the local CLI or the remote worker.

export function createPlaudWorkerClient({ baseUrl = '', secret = '', fetchImpl = fetch } = {}) {
  if (!baseUrl || !secret) {
    throw Object.assign(new Error('PLAUD worker is not configured (PLAUD_WORKER_URL and PLAUD_WORKER_SECRET).'), { code: 'PLAUD_WORKER_NOT_CONFIGURED' })
  }
  const root = String(baseUrl).replace(/\/+$/, '')

  async function get(path) {
    const res = await fetchImpl(root + path, { headers: { 'X-Worker-Secret': secret }, signal: AbortSignal.timeout(30000) })
    const text = await res.text().catch(() => '')
    if (!res.ok) {
      let message = `plaud-worker ${res.status}`
      try { message = JSON.parse(text).error || message } catch { /* ignore */ }
      throw Object.assign(new Error(message), { code: 'PLAUD_WORKER_FAILED', statusCode: res.status })
    }
    return text
  }

  async function getJson(path) {
    const text = await get(path)
    return text ? JSON.parse(text) : null
  }

  return Object.freeze({
    async run(args) {
      const [cmd, id] = args || []
      if (cmd === 'summary') return get(`/recordings/${encodeURIComponent(id)}/summary`)
      if (cmd === 'audio') return get(`/recordings/${encodeURIComponent(id)}/audio`)
      return ''
    },
    async runJson(args) {
      const [cmd, id] = args || []
      if (cmd === 'me') {
        const h = await getJson('/health')
        if (!h?.connected) throw Object.assign(new Error('PLAUD is not authenticated — run `plaud login` on the worker.'), { code: 'PLAUD_NOT_AUTHENTICATED' })
        return { account: h.account || null }
      }
      if (cmd === 'files') return getJson('/recordings')
      if (cmd === 'file') return getJson(`/recordings/${encodeURIComponent(id)}`)
      if (cmd === 'transcript') return getJson(`/recordings/${encodeURIComponent(id)}/transcript`)
      return null
    },
  })
}
