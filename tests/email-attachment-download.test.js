import test from 'node:test'
import assert from 'node:assert/strict'
import { listMessageAttachments, getMessageAttachment, streamMessageAttachment } from '../lib/email/graphMail.js'

test('attachment lookup and download use the selected mailbox and message', async () => {
  const urls = []
  const fetchImpl = async (url, options) => {
    urls.push(url)
    assert.equal(options.headers.Authorization, 'Bearer token')
    return new Response(url.includes('/$value') ? 'PDF data' : JSON.stringify({ value: [] }), { status: 200 })
  }
  const source = { accessToken: 'token', accountEmail: 'service@beveridgelawfirm.com', messageId: 'msg/id', fetchImpl }
  await listMessageAttachments(source)
  await getMessageAttachment({ ...source, attachmentId: 'attachment/id' })
  const stream = await streamMessageAttachment({ ...source, attachmentId: 'attachment/id' })
  assert.equal(await new Response(stream).text(), 'PDF data')
  assert.ok(urls.every(url => url.startsWith('https://graph.microsoft.com/v1.0/users/service@beveridgelawfirm.com/messages/msg%2Fid/attachments')))
  assert.match(urls[2], /attachment%2Fid\/\$value$/)
})
