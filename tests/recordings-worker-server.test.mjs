import test from 'node:test'
import assert from 'node:assert/strict'
import { createPlaudWorkerServer } from '../worker/plaud-worker/index.js'

async function withServer(env, fn) {
  const server = createPlaudWorkerServer({ PLAUD_WORKER_SECRET: 's3cret', PLAUD_CLI_PATH: 'plaud', ...env })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const { port } = server.address()
  try { await fn(`http://127.0.0.1:${port}`) }
  finally { await new Promise((r) => server.close(r)) }
}

test('/healthz returns 200 without auth (platform liveness)', async () => {
  await withServer({}, async (base) => {
    const res = await fetch(`${base}/healthz`)
    assert.equal(res.status, 200)
    assert.equal(await res.text(), 'ok')
  })
})

test('data endpoints require the shared secret (timing-safe)', async () => {
  await withServer({}, async (base) => {
    const noSecret = await fetch(`${base}/recordings`)
    assert.equal(noSecret.status, 401)
    const wrong = await fetch(`${base}/recordings`, { headers: { 'X-Worker-Secret': 'wrong' } })
    assert.equal(wrong.status, 401)
  })
})

test('correct secret passes auth and reaches the CLI (absent -> 502, not 401)', async () => {
  await withServer({ PLAUD_CLI_PATH: 'this-cli-does-not-exist-xyz' }, async (base) => {
    const res = await fetch(`${base}/recordings`, { headers: { 'X-Worker-Secret': 's3cret' } })
    assert.equal(res.status, 502)
  })
})

test('empty secret rejects all authenticated routes', async () => {
  await withServer({ PLAUD_WORKER_SECRET: '' }, async (base) => {
    const res = await fetch(`${base}/recordings`, { headers: { 'X-Worker-Secret': '' } })
    assert.equal(res.status, 401)
  })
})
