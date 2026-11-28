import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createTylerSubmitApiHandler } from '../lib/efiling/tylerSubmitApi.js'

const pdfBytes = Buffer.from('%PDF-1.4\n% synthetic\n1234')
const docSha256 = createHash('sha256').update(pdfBytes).digest('hex')

function makeClient() {
  function chain(result) {
    const api = {
      select() { return api },
      eq() { return api },
      async maybeSingle() { return { data: result, error: null } },
    }
    return api
  }
  return {
    from(table) {
      if (table === 'matters') return chain({ id: 'matter-1' })
      if (table === 'mio_documents') return chain({ payload: { file_path: 'matter-1/doc.pdf', sha256: docSha256, file_size: pdfBytes.length } })
      return chain(null)
    },
    storage: {
      from: () => ({ download: async () => ({ data: { arrayBuffer: async () => pdfBytes.buffer.slice(pdfBytes.byteOffset, pdfBytes.byteOffset + pdfBytes.byteLength) }, error: null }) }),
    },
  }
}

const env = { SUPABASE_URL: 'https://db.supabase.co', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service' }
const fetchImpl = async () => ({ ok: true, json: async () => ({ id: 'user-1' }) })
const createClientImpl = () => makeClient()

const draft = { id: 'd-1', matterId: 'matter-1', documentId: 'doc-1', courtLocationId: 'court-1', causeNumber: '123-F', filingCode: 'Motion', filingMode: 'efile_only', paymentAccountId: 'a-1', serviceContacts: [] }

function invoke(handler, { method = 'POST', headers = { authorization: 'Bearer tok' }, body } = {}) {
  let status = 200
  let payload
  const res = {
    setHeader() { return res },
    status(n) { status = n; return res },
    json(data) { payload = data; return res },
  }
  return handler({ method, headers, body }, res).then(() => ({ status, body: payload }))
}

test('HTTP endpoint dry run returns a dry-run result without any network send', async () => {
  const handler = createTylerSubmitApiHandler({ fetchImpl, createClientImpl, env })
  const res = await invoke(handler, { body: { draft, environment: 'stage', idempotencyKey: 'k-1' } })
  assert.equal(res.status, 200)
  assert.equal(res.body.ok, true)
  assert.equal(res.body.dryRun, true)
  assert.equal(res.body.sent, false)
  assert.equal(res.body.networkCallMade, false)
  assert.equal(res.body.intent.matterId, 'matter-1')
  assert.equal(res.body.intent.ownerId, 'user-1')
})

test('HTTP endpoint rejects a missing session token', async () => {
  const handler = createTylerSubmitApiHandler({ fetchImpl, createClientImpl, env })
  const res = await invoke(handler, { headers: {}, body: { draft } })
  assert.equal(res.status, 401)
})

test('HTTP endpoint rejects a non-POST method', async () => {
  const handler = createTylerSubmitApiHandler({ fetchImpl, createClientImpl, env })
  const res = await invoke(handler, { method: 'GET' })
  assert.equal(res.status, 405)
})
