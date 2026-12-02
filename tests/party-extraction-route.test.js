// Synthetic data only. No sign-in, production reads, or network writes.
import test from 'node:test'
import assert from 'node:assert/strict'
import { extractOutputText, extractPartiesWithAi, normalizeParties, parsePartiesJson, sanitizeDocuments } from '../lib/party-extraction.js'
import handler from '../api/marketing-audit.js'

test('parsePartiesJson reads {parties:[...]} and bare arrays, tolerating fences', () => {
  assert.equal(parsePartiesJson('```json\n{"parties":[{"name":"Jane Doe"}]}\n```').length, 1)
  assert.equal(parsePartiesJson('[{"name":"John Doe"}]')[0].name, 'John Doe')
  assert.equal(parsePartiesJson('not json at all').length, 0)
})

test('parsePartiesJson returns [] instead of throwing on malformed JSON', () => {
  assert.equal(parsePartiesJson('{"parties": [{"name": "Jane Doe", "role": "Petitioner",}]}').length, 0)
  assert.equal(parsePartiesJson('Here are the parties: Andrea Tucker (Respondent), Office of the Attorney General (Petitioner).').length, 0)
})

test('normalizeParties whitelists roles and attorney types', () => {
  const parties = normalizeParties([
    { name: 'Jane Doe', role: 'Petitioner', attorneyType: 'Party Attorney', attorney: { name: 'Ben Beveridge' }, confidence: 'high' },
    { name: 'Bob', role: 'Witness', attorneyType: 'Random' }
  ])
  assert.equal(parties.length, 2)
  assert.equal(parties[0].role, 'Petitioner')
  assert.equal(parties[0].source, 'client')
  assert.equal(parties[0].attorney.name, 'Ben Beveridge')
  assert.equal(parties[1].role, '')
  assert.equal(parties[1].attorneyType, '')
})

test('sanitizeDocuments caps doc count and filters empty text', () => {
  const docs = Array.from({ length: 15 }, (_, i) => ({ fileName: `f${i}.pdf`, text: `text ${i}` }))
  docs.push({ fileName: 'empty.pdf', text: '   ' })
  const out = sanitizeDocuments(docs)
  assert.equal(out.length, 12)
  assert.equal(out[0].text, 'text 0')
})

test('sanitizeDocuments truncates long text per document', () => {
  const out = sanitizeDocuments([{ fileName: 'long.pdf', text: 'x'.repeat(20000) }])
  assert.equal(out[0].text.length, 6000)
})

test('extractOutputText handles direct, message content, and reasoning summary blocks', () => {
  assert.equal(extractOutputText({ output_text: 'direct' }), 'direct')
  assert.equal(extractOutputText({ output: [{ type: 'message', content: [{ type: 'output_text', text: 'hello' }] }] }), 'hello')
  assert.ok(extractOutputText({ output: [{ type: 'reasoning', summary: [{ type: 'summary_text', text: 'thought' }] }] }).includes('thought'))
  assert.equal(extractOutputText({ output: [] }), '')
})

test('extractPartiesWithAi surfaces a parse failure instead of silently returning empty', async () => {
  process.env.OPENAI_API_KEY = 'test-key'
  const fetcher = async () => ({
    ok: true,
    json: async () => ({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'The parties are Andrea Tucker (Respondent) and OAG (Petitioner).' }] }] })
  })
  const result = await extractPartiesWithAi([{ fileName: 'a.pdf', text: 'IN THE INTEREST OF CHANDLER JORDYN, A CHILD' }], fetcher)
  assert.equal(result.aiConfigured, true)
  assert.equal(result.parties.length, 0)
  assert.ok(result.rawLen > 0, 'rawLen reflects non-empty provider text')
  assert.equal(result.rawCount, 0)
  assert.equal(result.providerStatus, 'completed')
  assert.equal(result.error, 'AI output contained no parseable parties.')
})

test('extractPartiesWithAi returns parties from valid JSON', async () => {
  process.env.OPENAI_API_KEY = 'test-key'
  const fetcher = async () => ({
    ok: true,
    json: async () => ({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: '{"parties":[{"name":"Andrea Tucker","role":"Respondent"}]}' }] }] })
  })
  const result = await extractPartiesWithAi([{ fileName: 'a.pdf', text: 'x' }], fetcher)
  assert.equal(result.parties.length, 1)
  assert.equal(result.parties[0].name, 'Andrea Tucker')
  assert.equal(result.rawLen > 0, true)
  assert.equal(result.rawCount, 1)
})

test('party route rejects an empty provider response and returns safe diagnostics', async () => {
  const originalFetch = globalThis.fetch
  const originalUrl = process.env.SUPABASE_URL
  const originalAnon = process.env.SUPABASE_ANON_KEY
  const originalKey = process.env.OPENAI_API_KEY
  process.env.SUPABASE_URL = 'https://example.test'
  process.env.SUPABASE_ANON_KEY = 'test-anon'
  process.env.OPENAI_API_KEY = 'test-key'
  globalThis.fetch = async (url) => {
    if (String(url).endsWith('/auth/v1/user')) return { ok: true, json: async () => ({ email: 'test@beveridgelawfirm.com' }) }
    if (String(url).endsWith('/v1/responses')) return { ok: true, status: 200, json: async () => ({ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [] }) }
    throw new Error('unexpected URL')
  }
  const res = { status(code) { this.code = code; return this }, setHeader() { return this }, end(body) { this.body = JSON.parse(body) } }
  try {
    await handler({ method: 'POST', headers: { authorization: 'Bearer test-session' }, body: { action: 'party_extraction', documents: [{ fileName: 'answer.pdf', text: 'Andrea Tucker, Respondent' }] } }, res)
    assert.equal(res.code, 502)
    assert.equal(res.body.ok, false)
    assert.equal(res.body.extractorVersion, 'party-v2')
    assert.equal(res.body.inputDocs, 1)
    assert.equal(res.body.providerStatus, 'incomplete')
    assert.equal(res.body.finishReason, 'max_output_tokens')
    assert.equal(res.body.providerHttpStatus, 200)
    assert.match(res.body.error, /incomplete \(max_output_tokens\)/)
  } finally {
    globalThis.fetch = originalFetch
    for (const [key, value] of [['SUPABASE_URL', originalUrl], ['SUPABASE_ANON_KEY', originalAnon], ['OPENAI_API_KEY', originalKey]]) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

