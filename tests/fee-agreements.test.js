import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { PDFDocument } from 'pdf-lib'
import { agreementLink, clientAgreement, createAgreement } from '../lib/feeAgreements.js'

test('Mio preserves the reviewed PDF, requires explicit consent, and records a signature once', async () => {
  const savedSecret = process.env.MIO_FEE_AGREEMENT_LINK_SECRET
  process.env.MIO_FEE_AGREEMENT_LINK_SECRET = 'synthetic-test-secret'
  try {
    const files = new Map()
    let row
    let commits = 0
    const db = {
      from() {
        const queries = {}
        const query = {
          select: () => query,
          eq(field, value) { queries[field] = value; return query },
          async maybeSingle() {
            const matches = Object.entries(queries).every(([key, value]) => row?.[key] === value)
            return { data: matches ? { ...row } : null }
          },
        }
        return query
      },
      storage: { from: bucket => {
        assert.equal(bucket, 'mio-fee-agreements')
        return {
          async upload(path, bytes) {
            assert.ok(!files.has(path))
            files.set(path, Buffer.from(bytes))
            return { data: { path } }
          },
          async download(path) { return { data: new Blob([files.get(path)]) } },
          async createSignedUrl(path) {
            assert.ok(files.has(path))
            return { data: { signedUrl: 'https://storage.invalid/' + path } }
          },
          async remove(paths) { paths.forEach(path => files.delete(path)) },
        }
      } },
      async rpc(name, args) {
        if (name === 'mio_fee_agreement_create') {
          row = { ...args.p_agreement, expires_at: '2999-01-01' }
          return { data: true }
        }
        assert.equal(name, 'mio_fee_agreement_event')
        assert.equal(args.p_kind, 'signed')
        if (row.signed_at || row.revoked_at) return { data: false }
        commits++
        Object.assign(row, { signed_at: args.p_signed_at, signed_file: args.p_file,
          signed_sha256: args.p_sha256, evidence: args.p_evidence })
        return { data: true }
      },
    }
    const pdf = await PDFDocument.create()
    pdf.addPage()
    await createAgreement(db, { matter_id: 'test-matter', user_id: 'test-owner', revision: 0 }, {
      pdf: await pdf.save(),
      fields: [{ semantic: 'client_name', page: 0, x: 40, y: 120, width: 240, height: 20 },
        { semantic: 'client_signature', page: 0, x: 40, y: 250, width: 240, height: 20 }],
      values: { client_name: 'Zoë Test' },
      email: 'test@example.invalid', name: 'Zoë Test', subject: 'Fee agreement', message: 'Please review.',
    })

    const token = new URL(agreementLink(row)).hash.slice(1)
    const request = { headers: { 'user-agent': 'Signature test' } }
    const credentials = { id: row.id, token }
    let notifications = 0
    const call = (action, values) => clientAgreement(request, { action, ...credentials, ...values }, db, async (_db, signed) => {
      assert.equal(signed.signed_at, row.signed_at)
      notifications++
      throw new Error('Synthetic email outage')
    })
    await assert.rejects(call('agreement_load', { token: 'a'.repeat(64) }), { status: 404 })
    const originalPath = row.id + '/agreement.pdf'
    const original = Buffer.from(files.get(originalPath))
    const review = await call('agreement_load')
    assert.equal(review.status, 'awaiting_signature')
    assert.equal(review.original_sha256, createHash('sha256').update(original).digest('hex'))
    const submission = { name: 'Zoë Test', consent: true, original_sha256: review.original_sha256 }
    await assert.rejects(call('agreement_sign', { ...submission, consent: false }), { status: 400 })
    await assert.rejects(call('agreement_sign', { ...submission, original_sha256: 'wrong' }), { status: 409 })
    files.set(originalPath, Buffer.from('tampered'))
    await assert.rejects(call('agreement_sign', submission), { status: 409 })
    files.set(originalPath, original)
    const results = await Promise.all([call('agreement_sign', submission), call('agreement_sign', submission)])
    assert.deepEqual(results.map(result => result.status), ['signed', 'signed'])
    assert.equal(results[0].download_url, results[1].download_url)
    assert.equal(commits, 1)
    assert.equal(notifications, 1)
    assert.equal(files.size, 2)
    assert.deepEqual(files.get(originalPath), original)
    const signed = files.get(row.signed_file)
    assert.equal(row.signed_sha256, createHash('sha256').update(signed).digest('hex'))
    assert.equal((await PDFDocument.load(signed)).getPageCount(), 2)
    assert.equal(row.evidence.typed_name, 'Zoë Test')
    assert.equal(row.evidence.recipient_email, 'test@example.invalid')
    assert.equal(row.evidence.original_sha256, review.original_sha256)
    row.expires_at = '2000-01-01'
    await assert.rejects(call('agreement_load'), { status: 410 })
  } finally {
    if (savedSecret === undefined) delete process.env.MIO_FEE_AGREEMENT_LINK_SECRET
    else process.env.MIO_FEE_AGREEMENT_LINK_SECRET = savedSecret
  }
})
