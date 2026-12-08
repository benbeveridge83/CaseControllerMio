import test from 'node:test'
import assert from 'node:assert/strict'
import { sha256Hex, createFilingStorage } from '../lib/court/filingStorage.js'

test('sha256Hex computes a stable 64-char digest', () => {
  const h = sha256Hex('hello')
  assert.match(h, /^[a-f0-9]{64}$/)
  assert.equal(sha256Hex('hello'), h)
})

test('filing storage registers and dedupes by sha256', async () => {
  const inserted = []
  const db = {
    from: () => ({
      select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
      insert: (row) => { inserted.push(row); return { select: () => ({ single: async () => ({ data: { id: 'r1' }, error: null }) }) } },
    }),
  }
  const store = createFilingStorage({ url: 'https://x', serviceKey: 'k', supabase: db })
  const first = await store.register({ ownerId: 'u1', matterId: 'm1', storagePath: '/path/doc.pdf', sha256: 'a'.repeat(64), fileName: 'doc.pdf' })
  assert.equal(first.duplicate, false)
  assert.equal(inserted.length, 1)

  // second registration with same sha256 -> dedupe (mock now returns existing)
  const db2 = { from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: 'r1', sha256: 'a'.repeat(64) }, error: null }) }) }) }), insert: () => { throw new Error('should not insert') } }) }
  const store2 = createFilingStorage({ url: 'https://x', serviceKey: 'k', supabase: db2 })
  const second = await store2.register({ ownerId: 'u1', matterId: 'm1', storagePath: '/path/other.pdf', sha256: 'a'.repeat(64), fileName: 'other.pdf' })
  assert.equal(second.duplicate, true)
  assert.equal(second.id, 'r1')
})

test('filing storage requires the service role', () => {
  assert.throws(() => createFilingStorage({ env: {} }), /not configured/)
})
