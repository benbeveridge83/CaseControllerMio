// PLAUD persistent worker — a small cloud-hosted Node HTTP service (Railway).
//
// Runs the supported PLAUD CLI (`@plaud-ai/cli`) on an always-on host so Mio (on
// Vercel) can reach PLAUD recordings even when no local machine is on. The OAuth
// tokens live on this worker at ~/.plaud/tokens.json (persist via a Railway
// volume) and are never sent to Mio. Mio authenticates with a shared secret header.
//
// Endpoints:
//   GET /healthz                      -> liveness (no auth; Railway healthcheck)
//   GET /health                       -> { connected, account }   (auth)
//   GET /recordings                  -> [{ id, name, created_at, duration, … }] (auth)
//   GET /recordings/:id              -> full metadata + availability          (auth)
//   GET /recordings/:id/transcript   -> timestamped transcript               (auth)
//   GET /recordings/:id/summary      -> AI summary (text)                    (auth)
//   GET /recordings/:id/audio        -> 24-hour audio download URL (text)    (auth)

import http from 'node:http'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { timingSafeEqual } from 'node:crypto'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const execFileAsync = promisify(execFile)

export function createPlaudWorkerServer(env = process.env) {
  const SECRET = String(env.PLAUD_WORKER_SECRET || '').trim()
  const BIN = String(env.PLAUD_CLI_PATH || 'plaud').trim()
  const TIMEOUT = Number(env.PLAUD_CLI_TIMEOUT || 30000)

  // Timing-safe shared-secret comparison (no early-exit length leak).
  function authorized(req) {
    if (!SECRET) return false
    const got = Buffer.from(String(req.headers['x-worker-secret'] || ''))
    const want = Buffer.from(SECRET)
    if (got.length !== want.length) return false
    return timingSafeEqual(got, want)
  }

  async function runCli(args) {
    const { stdout } = await execFileAsync(BIN, args, { timeout: TIMEOUT, maxBuffer: 16 * 1024 * 1024 })
    return String(stdout || '').trim()
  }

  async function runJson(args) {
    const out = await runCli(args)
    if (!out) return null
    try { return JSON.parse(out) } catch { throw Object.assign(new Error(`plaud ${args[0]} did not return JSON.`), { code: 'PLAUD_BAD_PAYLOAD' }) }
  }

  function text(res, body, status = 200) { res.writeHead(status, { 'Content-Type': 'text/plain' }); res.end(body) }
  function json(res, body, status = 200) { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)) }

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost')

    // Unauthenticated liveness for the platform healthcheck.
    if (req.method === 'GET' && (url.pathname === '/healthz' || url.pathname === '/')) return text(res, 'ok')

    if (!authorized(req)) return json(res, { error: 'Unauthorized' }, 401)

    try {
      if (req.method === 'GET' && url.pathname === '/health') {
        const me = await runJson(['me']).catch(() => null)
        return json(res, { connected: Boolean(me), account: me?.email || me?.account || null })
      }
      if (req.method === 'GET' && url.pathname === '/recordings') {
        const files = await runJson(['files', '--page-size', '50'])
        return json(res, Array.isArray(files) ? files : (files?.files || files?.items || []))
      }
      const m = url.pathname.match(/^\/recordings\/([^/]+)(?:\/(transcript|summary|audio))?$/)
      if (m && req.method === 'GET') {
        const id = decodeURIComponent(m[1])
        const kind = m[2]
        if (kind === 'transcript') return json(res, await runJson(['transcript', id]))
        if (kind === 'summary') return text(res, await runCli(['summary', id]))
        if (kind === 'audio') return text(res, await runCli(['audio', id]))
        return json(res, await runJson(['file', id]))
      }
      return json(res, { error: 'Not found' }, 404)
    } catch (e) {
      return json(res, { error: e.message || 'plaud worker failed' }, 502)
    }
  })
}

export function startPlaudWorker(env = process.env) {
  const PORT = Number(env.PORT || 8787)
  const server = createPlaudWorkerServer(env)
  server.listen(PORT, '0.0.0.0', () => console.log(`plaud-worker listening on 0.0.0.0:${PORT}`))
  return server
}

// Start only when run directly (not when imported by tests).
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  startPlaudWorker()
}

