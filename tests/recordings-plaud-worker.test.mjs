import test from 'node:test'
import assert from 'node:assert/strict'
import { createPlaudWorkerClient } from '../lib/recordings/plaudWorker.js'
import { createPlaudAdapter } from '../lib/recordings/plaudAdapter.js'

// Fake worker: responds to the HTTP endpoints the real worker serves.
function fakeWorker(routes) {
  return async (url, opts = {}) => {
    const u = new URL(url)
    const secret = opts.headers?.['X-Worker-Secret']
    if (secret !== 's3cret') return { ok: false, status: 401, text: async () => JSON.stringify({ error: 'Unauthorized' }) }
    const handler = routes[u.pathname] || (() => { throw new Error('no route') })
    try {
      const body = await handler()
      return { ok: true, status: 200, text: async () => body }
    } catch (e) {
      return { ok: false, status: 502, text: async () => JSON.stringify({ error: e.message }) }
    }
  }
}

test('worker client requires baseUrl and secret', () => {
  assert.throws(() => createPlaudWorkerClient({}), /not configured/)
})

test('worker client sends the shared secret and maps commands to endpoints', async () => {
  const seen = []
  const fetchImpl = fakeWorker({
    '/health': async () => JSON.stringify({ connected: true, account: 'ben@example.test' }),
    '/recordings': async () => JSON.stringify([{ id: 'p1', name: 'Meeting', created_at: '2026-12-18T16:00:00Z', duration: 60 }]),
    '/recordings/p1': async () => JSON.stringify({ id: 'p1', name: 'Meeting', created_at: '2026-12-18T16:00:00Z' }),
    '/recordings/p1/transcript': async () => JSON.stringify([{ start: 0, end: 5, speaker: 'A', text: 'hello' }]),
    '/recordings/p1/summary': async () => 'A meeting summary.',
    '/recordings/p1/audio': async () => 'https://download.example/p1',
  })
  const client = createPlaudWorkerClient({ baseUrl: 'https://worker.example/', secret: 's3cret', fetchImpl })

  const me = await client.runJson(['me'])
  assert.deepEqual(me, { account: 'ben@example.test' })
  assert.deepEqual(await client.runJson(['files', '--page-size', '50']), [{ id: 'p1', name: 'Meeting', created_at: '2026-12-18T16:00:00Z', duration: 60 }])
  assert.equal((await client.runJson(['file', 'p1'])).name, 'Meeting')
  assert.deepEqual(await client.runJson(['transcript', 'p1']), [{ start: 0, end: 5, speaker: 'A', text: 'hello' }])
  assert.equal(await client.run(['summary', 'p1']), 'A meeting summary.')
  assert.equal(await client.run(['audio', 'p1']), 'https://download.example/p1')
})

test('worker client reports not-connected when the worker is unauthenticated', async () => {
  const fetchImpl = fakeWorker({ '/health': async () => JSON.stringify({ connected: false, account: null }) })
  const client = createPlaudWorkerClient({ baseUrl: 'https://worker.example/', secret: 's3cret', fetchImpl })
  const adapter = createPlaudAdapter({ cli: client })
  const h = await adapter.health()
  assert.equal(h.connected, false)
  assert.match(h.error || '', /not authenticated/i)
})

test('worker client surfaces a 401 as a failure', async () => {
  const fetchImpl = async () => ({ ok: false, status: 401, text: async () => JSON.stringify({ error: 'Unauthorized' }) })
  const client = createPlaudWorkerClient({ baseUrl: 'https://worker.example/', secret: 'wrong', fetchImpl })
  await assert.rejects(() => client.runJson(['files']), /Unauthorized/)
})
