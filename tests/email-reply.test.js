import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createReplyService } from '../lib/email/replyService.js'
import { composerPatch, cleanReplyHtml, outlookUploadUrl, DIRECT_ATTACHMENT_BYTES, UPLOAD_CHUNK_BYTES } from '../lib/email/replyModel.js'
const accountEmail = 'service@beveridgelawfirm.com'
function fixture({ sendStatus = 202, sendFailure = false, scopes = ['Mail.ReadWrite.Shared','Mail.Send.Shared'] } = {}) {
  const rows = new Map(), calls = [], files = []
  let draft = { id: 'graph-draft', isDraft: true, subject: 'RE: Matter', toRecipients: [{ emailAddress: { address: 'replyto@example.test' } }], ccRecipients: [{ emailAddress: { address: 'counsel@example.test' } }], body: { content: '<p>Original conversation</p>' } }
  const repo = {
    async get(id, user) { const row = rows.get(id); if (!row || row.user_id !== user) throw Object.assign(new Error('Not found'), { statusCode: 404 }); return structuredClone(row) },
    async reserve(row) { if (rows.has(row.id)) return { row: await this.get(row.id, row.user_id), created: false }; rows.set(row.id, { upload_sessions: {}, ...row }); return { row: structuredClone(rows.get(row.id)), created: true } },
    async change(id, user, patch, state) { const row = rows.get(id); if (!row || row.user_id !== user) throw new Error('Not found'); if (state && row.state !== state) throw Object.assign(new Error('Conflict'), { statusCode: 409 }); const next = { ...row, ...patch }; rows.set(id, next); return structuredClone(next) },
  }
  const fetchImpl = async (url, options) => {
    const path = new URL(url).pathname, body = options.body && typeof options.body === 'string' ? JSON.parse(options.body) : options.body
    calls.push({ url, path, ...options, body })
    let data = {}, status = 200
    if (path.endsWith('/createReply') || path.endsWith('/createReplyAll')) { status = 201; data = draft }
    else if (path.endsWith('/send')) { if (sendFailure) throw new Error('Connection dropped'); status = sendStatus; data = status === 202 ? {} : { error: { message: 'Denied' } } }
    else if (path.endsWith('/createUploadSession')) data = { uploadUrl: 'https://outlook.office.com/upload/private', expirationDateTime: new Date(Date.now() + 60000).toISOString() }
    else if (path === '/upload/private' && options.method === 'PUT') { const range = options.headers['Content-Range']; status = range.match(/-(\d+)\/(\d+)/)[1] === String(Number(range.match(/\/(\d+)/)[1]) - 1) ? 201 : 200; if (status === 201) files.push({ id: 'large', name: 'large.pdf', size: DIRECT_ATTACHMENT_BYTES }) }
    else if (path.endsWith('/attachments')) { if (options.method === 'POST') { files.push({ id: 'file'+(files.length+1), name: body.name, size: Buffer.from(body.contentBytes, 'base64').length, isInline: !!body.isInline, contentId: body.contentId }); status = 201 } else data = { value: files } }
    else if (options.method === 'PATCH') draft = { ...draft, ...body }
    else data = draft
    return new Response(status === 202 ? null : JSON.stringify(data), { status })
  }
  const service = createReplyService({ repository: repo, accounts: [accountEmail], getConnection: async () => ({ token: { accessToken: 'test-only', scopes } }), fetchImpl })
  const input = { draftKey: randomUUID(), sourceId: 'same-source-id', accountEmail, replyAll: true }
  return { service, input, rows, calls }
}
test('reply model validates and deduplicates recipients and strips unsafe markup', () => {
  const patch = composerPatch({ to: 'Client <CLIENT@example.test>', cc: 'client@example.test; counsel@example.test', bcc: 'hidden@example.test', subject: 'RE: Matter', html: '<p onclick="bad()">Reply<script>bad()</script><img src=x><b>bold</b></p>' })
  assert.deepEqual(patch.toRecipients, [{ emailAddress: { address: 'client@example.test' } }])
  assert.equal(patch.ccRecipients.length, 1); assert.equal(patch.bccRecipients.length, 1)
  assert.equal(patch.html, '<p>Reply<b>bold</b></p>')
  assert.throws(() => composerPatch({ to: 'invalid' }), /Invalid email/)
  assert.throws(() => composerPatch({ subject: 'a\nb' }), /one line/)
  assert.throws(() => outlookUploadUrl('https://evil.test/upload'), /unsupported/)
  assert.ok(!cleanReplyHtml('<a href="javascript:bad()">x</a>').includes('javascript'))
})
test('provider reply-all uses source mailbox, saves edited recipients/quote/attachments, sends once', async () => {
  const { service, input, calls, rows } = fixture()
  const prepared = await service.prepare(input, 'owner')
  assert.deepEqual(prepared.to, ['replyto@example.test'])
  assert.deepEqual(prepared.cc, ['counsel@example.test'])
  await service.prepare(input, 'owner')
  assert.equal(calls.filter(c => c.path.endsWith('/createReplyAll')).length, 1)
  assert.ok(calls.every(c => c.path.includes('/users/service%40beveridgelawfirm.com/')))
  await assert.rejects(service.status(input, 'other'), /Not found/)
  await assert.rejects(service.prepare({ ...input, sourceId: 'different' }, 'owner'), /another reply/)
  await service.addAttachment({ ...input, name: 'order.pdf', size: 3, contentBytes: 'YWJj' }, 'owner')
  await service.save({ ...input, to: 'new@example.test', cc: 'cc@example.test', bcc: 'bcc@example.test', subject: 'Edited reply', html: '<p>Thank you.</p>' }, 'owner')
  const patch = calls.find(c => c.method === 'PATCH').body
  assert.equal(patch.toRecipients[0].emailAddress.address, 'new@example.test')
  assert.equal(patch.bccRecipients[0].emailAddress.address, 'bcc@example.test')
  assert.match(patch.body.content, /Original conversation/)
  await assert.rejects(service.send({ ...input, sendRequestId: randomUUID() }, 'owner'), /Use Send/)
  const results = await Promise.allSettled([1,2].map(() => service.send({ ...input, confirmed: true, sendRequestId: randomUUID() }, 'owner')))
  assert.ok(results.some(r => r.value?.state === 'accepted'))
  await service.send({ ...input, confirmed: true, sendRequestId: randomUUID() }, 'owner')
  assert.equal(calls.filter(c => c.path.endsWith('/send')).length, 1)
  assert.equal(rows.get(input.draftKey).state, 'accepted')
})
test('send uncertainty persists and never automatically retries; scope rejection keeps draft', async () => {
  for (const setup of [{ sendFailure: true }, { sendStatus: 403 }, { scopes: ['Mail.ReadWrite.Shared'] }]) {
    const { service, input, calls, rows } = fixture(setup)
    await service.prepare(input, 'owner')
    await service.save({ ...input, to: 'client@example.test', html: '<p>Reply</p>' }, 'owner')
    const send = () => service.send({ ...input, confirmed: true, sendRequestId: randomUUID() }, 'owner')
    if (setup.sendFailure) { assert.equal((await send()).state, 'uncertain'); assert.equal((await send()).state, 'uncertain'); assert.equal(calls.filter(c => c.path.endsWith('/send')).length, 1) }
    else { await assert.rejects(send(), /Reconnect|denied/); assert.equal(rows.get(input.draftKey).state, 'draft') }
  }
})
test('large uploads are ordered, source-scoped and never forward bearer tokens to upload URLs', async () => {
  const { service, input, calls } = fixture()
  await service.prepare(input, 'owner')
  const pending = await service.beginUpload({ ...input, name: 'large.pdf', size: DIRECT_ATTACHMENT_BYTES }, 'owner')
  const chunk = Buffer.alloc(UPLOAD_CHUNK_BYTES).toString('base64')
  await assert.rejects(service.uploadChunk({ ...input, ...pending, offset: 1, contentBytes: chunk }, 'owner'), /out-of-order/)
  for (let offset = 0; offset < DIRECT_ATTACHMENT_BYTES; offset += UPLOAD_CHUNK_BYTES) await service.uploadChunk({ ...input, ...pending, offset, contentBytes: chunk }, 'owner')
  const puts = calls.filter(c => c.method === 'PUT')
  assert.equal(puts.length, 3)
  assert.ok(puts.every(c => !c.headers.Authorization))
  assert.equal((await service.status(input, 'owner')).attachments[0].name, 'large.pdf')
})

test('new composition creates a real draft in its selected mailbox without a source reply or automatic send', async () => {
  const { service, input, calls } = fixture()
  await service.prepare({ ...input, composeNew: true, sourceId: undefined }, 'owner')
  const create = calls.find(call => call.method === 'POST')
  assert.ok(create.path.endsWith('/messages'))
  assert.ok(!create.path.includes('createReply'))
  assert.deepEqual(create.body.toRecipients, [])
  assert.equal(calls.some(call => call.path.endsWith('/send')), false)
})

test('saved reply signature logos become real inline attachments once and remain editable on reopen',async()=>{
 const {service,input,calls,rows}=fixture()
 await service.prepare(input,'owner')
 const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1cAAAAASUVORK5CYII='
 const html=`<p>Reply text</p><div data-mio-signature="true"><p>Benjamin Beveridge</p><img src="data:image/png;base64,${png}"><p>CONFIDENTIALITY NOTICE</p></div>`
 await service.save({...input,to:'client@example.test',html},'owner')
 await service.save({...input,to:'client@example.test',html},'owner')
 const posts=calls.filter(c=>c.path.endsWith('/attachments')&&c.method==='POST')
 assert.equal(posts.length,1);assert.equal(posts[0].body.isInline,true)
 assert.match(calls.filter(c=>c.method==='PATCH').at(-1).body.body.content,/src="cid:mio-logo-/)
 assert.match(rows.get(input.draftKey).reply_html,/data:image\/png/)
})
