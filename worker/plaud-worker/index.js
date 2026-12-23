// PLAUD persistent worker — a small cloud-hosted Node HTTP service.
//
// Runs the supported PLAUD CLI (`@plaud-ai/cli`) on an always-on host so Mio (on
// Vercel) can reach PLAUD recordings even when no local machine is on. The OAuth
// tokens live on this worker at ~/.plaud/tokens.json (persist via a volume) and
// are never sent to Mio. Mio authenticates with a shared secret header.
//
// Endpoints (all require `X-Worker-Secret: <PLAUD_WORKER_SECRET>`):
//   GET /health                      -> { connected, account }
//   GET /recordings                  -> [{ id, name, created_at, duration, … }]
//   GET /recordings/:id              -> full metadata + availability
//   GET /recordings/:id/transcript   -> timestamped transcript
//   GET /recordings/:id/summary      -> AI summary (text)
//   GET /recordings/:id/audio        -> 24-hour audio download URL (text)

import http from 'node:http'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

const SECRET = String(process.env.PLAUD_WORKER_SECRET || '').trim()
const BIN = String(process.env.PLAUD_CLI_PATH || 'plaud').trim()
const PORT = Number(process.env.PORT || 8787)
const TIMEOUT = Number(process.env.PLAUD_CLI_TIMEOUT || 30000)

function authorized(req) {
  return SECRET && req.headers['x-worker-secret'] === SECRET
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

const server = http.createServer(async (req, res) => {
  if (!authorized(req)) return json(res, { error: 'Unauthorized' }, 401)
  const url = new URL(req.url, 'http://localhost')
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

server.listen(PORT, () => console.log(`plaud-worker listening on :${PORT}`))
