import test from 'node:test'
import assert from 'node:assert/strict'
import { sendLargeSignedNotice } from '../lib/portal/signedAttachment.js'

function fixture(failUpload = false) {
  const bytes = Buffer.alloc(7 * 1024 * 1024, 44)
  const calls = [], chunks = []
  const args = {
    ownerEmail: 'staff@beveridgelawfirm.com', staffId: 'staff', message: { subject: 'Test' },
    attachment: { name: 'Test - signed.pdf', bytes },
    getToken: async () => 'synthetic',
    prepareMessage: async value => value,
    graph: async call => {
      calls.push(call)
      if (call.path.endsWith('/messages')) return { status: 201, data: { id: 'draft' } }
      if (call.path.endsWith('/createUploadSession')) return { status: 201, data: { uploadUrl: 'https://outlook.office.com/upload' } }
      return { status: call.method === 'DELETE' ? 204 : 202 }
    },
    fetchImpl: async (_url, request) => {
      chunks.push(request)
      return { status: failUpload ? 500 : chunks.length === 3 ? 201 : 200 }
    },
  }
  return { args, calls, chunks, bytes }
}
test('large signed PDFs are uploaded in ordered ranges before the owner mailbox sends', async () => {
  const { args, calls, chunks, bytes } = fixture()
  await sendLargeSignedNotice(args)
  assert.equal(calls[0].path, '/users/staff%40beveridgelawfirm.com/messages')
  assert.equal(calls[1].body.AttachmentItem.size, bytes.length)
  assert.match(calls.at(-1).path, /draft\/send$/)
  assert.deepEqual(Buffer.concat(chunks.map(chunk => chunk.body)), bytes)
  assert.equal(chunks[0].headers['Content-Range'], 'bytes 0-3145727/7340032')
  assert.equal(chunks[2].headers['Content-Range'], 'bytes 6291456-7340031/7340032')
  assert.equal(chunks[0].headers.Authorization, undefined)
})
test('failed upload never submits an incomplete email', async () => {
  const { args, calls } = fixture(true)
  await assert.rejects(sendLargeSignedNotice(args), { code: 'PORTAL_MAIL_ATTACHMENT_PREPARE' })
  assert.equal(calls.at(-1).method, 'DELETE')
  assert.ok(!calls.some(call => call.path.endsWith('/send')))
})
