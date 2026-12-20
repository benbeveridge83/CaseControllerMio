// Minimal local full-stack server for browser-based acceptance testing.
// Serves the static Vite build and routes /api/* to the real source handlers,
// loading the gitignored .env.testing into process.env. NOT for production.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { extname, join, normalize, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const staticDir = existsSync(join(root, 'dist')) ? join(root, 'dist') : join(root, '.vercel', 'output', 'static')

// Load .env.testing
const envFile = join(root, '.env.testing')
if (existsSync(envFile)) {
  for (const line of (await readFile(envFile, 'utf8')).split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim()
  }
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.mjs': 'text/javascript', '.woff2': 'font/woff2' }

async function readBody(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const raw = Buffer.concat(chunks).toString('utf8')
  if (!raw) return undefined
  try { return JSON.parse(raw) } catch { return raw }
}

function actionForPath(pathname) {
  if (pathname === '/api/court') return 'court'
  if (pathname === '/api/formspree-notifications') return 'formspree_notification'
  const m = pathname.match(/^\/api\/paralegal(?:\/(.+))?$/)
  if (!m) return null
  return (m[1] || '').replace(/-/g, '_')
}

async function serveStatic(res, pathname) {
  let filePath = join(staticDir, pathname === '/' ? 'index.html' : pathname)
  if (!existsSync(filePath) || pathname.endsWith('/')) filePath = join(staticDir, 'index.html')
  try {
    const data = await readFile(filePath)
    res.writeHead(200, { 'Content-Type': MIME[extname(filePath)] || 'application/octet-stream' })
    res.end(data)
  } catch {
    res.writeHead(404).end('not found')
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost')
  const pathname = url.pathname
  const action = actionForPath(pathname)

  if (action !== null) {
    const handlerModule = await import(pathToFileURL(join(root, 'api', 'paralegal.js')).href)
    const handler = handlerModule.default
    req.query = Object.fromEntries(url.searchParams.entries())
    req.query.action = action
    req.body = await readBody(req)
    let statusCode = 200
    res.status = (n) => { statusCode = n; return res }
    res.json = (v) => { res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.statusCode = statusCode; res.end(JSON.stringify(v)); return res }
    const origEnd = res.end.bind(res)
    res.end = (v) => { if (!res.writableEnded) { res.statusCode = statusCode; origEnd(v || '') } }
    await handler(req, res)
    return
  }

  if (pathname.startsWith('/api/')) { res.writeHead(404).end('no route'); return }
  await serveStatic(res, pathname)
})

export function startServer(port = Number(process.env.PORT || 4173)) {
  return new Promise((resolve) => {
    server.listen(port, () => resolve(server))
  })
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1].replace(/\\/g, '/')}`).href) {
  startServer().then(() => console.log(`local e2e server on http://localhost:${Number(process.env.PORT || 4173)}`))
}
