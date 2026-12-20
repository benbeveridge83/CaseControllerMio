import { inlineMailImages } from './signatureModel.js'
import { randomUUID } from 'node:crypto'
import { graphRequest } from '../paralegal/microsoft/graph.js'
import { attachmentMeta, composerPatch, cleanReplyHtml, replyText, outlookUploadUrl, MAX_ATTACHMENT_BYTES, DIRECT_ATTACHMENT_BYTES, UPLOAD_CHUNK_BYTES } from './replyModel.js'
const uuid = value => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ''))
const error = (message, statusCode = 400, code) => Object.assign(new Error(message), { statusCode, code })
function messagePath(row) { return `/users/${encodeURIComponent(row.account_email)}/messages/${encodeURIComponent(row.graph_draft_id)}` }
function addresses(list = []) { return list.map(r => r.emailAddress?.address || '').filter(Boolean) }
function decodeFile(value) {
  if (typeof value !== 'string' || value.length > 4 * DIRECT_ATTACHMENT_BYTES || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) throw error('Invalid attachment data.')
  return Buffer.from(value, 'base64')
}
export function createReplyService({ repository, getConnection, fetchImpl = fetch, accounts }) {
  const repo = repository
  const graph = options => graphRequest({ ...options, fetchImpl })
  async function context(id, userId, write = true) {
    if (!uuid(id)) throw error('A valid reply draft is required.')
    const row = await repo.get(id, userId)
    if (!accounts.includes(row.account_email)) throw error('Unsupported reply mailbox.', 403)
    const connection = await getConnection(userId, row.account_email)
    if (!connection) throw error('Connect this Outlook mailbox first.', 409, 'EMAIL_RECONNECT_REQUIRED')
    const scopes = new Set((connection.token.scopes || []).map(s => s.toLowerCase()))
    if (write && !scopes.has('mail.readwrite') && !scopes.has('mail.readwrite.shared')) throw error('Reconnect Outlook with mail read/write permission to compose replies.', 409, 'EMAIL_RECONNECT_REQUIRED')
    return { row, accessToken: connection.token.accessToken, canSend: scopes.has('mail.send') || scopes.has('mail.send.shared') }
  }
  async function attachments(ctx) {
    const result = await graph({ accessToken: ctx.accessToken, path: messagePath(ctx.row) + '/attachments', query: { $select: 'id,name,size,contentType,isInline', $top: 100 } })
    return (result.data.value || []).map(f => ({ id: f.id, name: f.name, size: f.size, contentType: f.contentType, isInline: !!f.isInline, contentId: f.contentId || '' }))
  }
  async function describe(ctx) {
    const { row } = ctx
    if (['accepted','uncertain','sending','discarded'].includes(row.state)) return { draftKey: row.id, accountEmail: row.account_email, state: row.state, canSend: ctx.canSend, error: row.last_error || '' }
    if (!row.graph_draft_id) throw error(row.last_error || 'This reply is still being prepared. Please retry shortly.', 409)
    const { data } = await graph({ accessToken: ctx.accessToken, path: messagePath(row) })
    if (!data.isDraft) throw error('This Outlook message is no longer a draft. Check Sent Items before composing another reply.', 409)
    return { draftKey: row.id, accountEmail: row.account_email, state: row.state, canSend: ctx.canSend, to: addresses(data.toRecipients), cc: addresses(data.ccRecipients), bcc: addresses(data.bccRecipients), subject: data.subject || '', quoteHtml: row.quote_html, replyHtml: row.reply_html, webLink: /^https:\/\//.test(data.webLink || '') ? data.webLink : '', pendingUploads: Object.entries(row.upload_sessions || {}).map(([uploadKey, file]) => ({ uploadKey, name: file.name })), attachments: await attachments(ctx) }
  }
  async function claim(ctx) {
    if (ctx.row.state !== 'draft') throw error('This draft is busy or has already been submitted. Check its status.', 409)
    ctx.row = await repo.change(ctx.row.id, ctx.row.user_id, { state: 'saving' }, 'draft')
  }
  async function release(ctx, patch = {}) { ctx.row = await repo.change(ctx.row.id, ctx.row.user_id, { state: 'draft', ...patch }, 'saving') }
  async function checkTotal(ctx, size) {
    const files = await attachments(ctx), pending = Object.values(ctx.row.upload_sessions || {}).reduce((total, s) => total + s.size, 0)
    if (files.reduce((total, f) => total + (Number(f.size) || 0), 0) + pending + size > MAX_ATTACHMENT_BYTES) throw error('Keep total attachments at or below 25 MB.')
  }
  return {
    async prepare(input, userId) {
      if (input.composeNew === true) { input = { ...input, sourceId: `new:${input.draftKey}`, replyAll: false } }
      if (!uuid(input.draftKey) || !accounts.includes(input.accountEmail) || !input.sourceId || String(input.sourceId).length > 2048 || typeof input.replyAll !== 'boolean') throw error('A source mailbox, message and reply type are required.')
      const connection = await getConnection(userId, input.accountEmail)
      const scopes = new Set((connection?.token.scopes || []).map(s => s.toLowerCase()))
      if (!connection || (!scopes.has('mail.readwrite') && !scopes.has('mail.readwrite.shared'))) throw error('Reconnect this Outlook mailbox with mail read/write permission.', 409, 'EMAIL_RECONNECT_REQUIRED')
      const reserved = await repo.reserve({ id: input.draftKey, user_id: userId, account_email: input.accountEmail, source_message_id: input.sourceId, reply_all: input.replyAll, state: 'creating' })
      let row = reserved.row
      if (row.account_email !== input.accountEmail || row.source_message_id !== input.sourceId || row.reply_all !== input.replyAll) throw error('This draft key belongs to another reply.', 409)
      let ctx = await context(row.id, userId)
      if (reserved.created) {
        try {
          const path = row.source_message_id.startsWith('new:') ? `/users/${encodeURIComponent(row.account_email)}/messages` : `/users/${encodeURIComponent(row.account_email)}/messages/${encodeURIComponent(row.source_message_id)}/${row.reply_all ? 'createReplyAll' : 'createReply'}`
          const { data } = await graph({ accessToken: ctx.accessToken, path, method: 'POST', body: row.source_message_id.startsWith('new:') ? { subject: '', body: { contentType: 'HTML', content: '' }, toRecipients: [] } : {} })
          if (!data.id || !data.isDraft) throw error('Outlook did not return a reply draft.', 502)
          row = await repo.change(row.id, userId, { graph_draft_id: data.id, quote_html: cleanReplyHtml(data.body?.content || ''), state: 'draft', last_error: null }, 'creating')
          ctx.row = row
        } catch (err) { await repo.change(row.id, userId, { state: 'failed', last_error: 'Could not prepare this Outlook reply. Check Outlook Drafts before starting another reply.' }, 'creating').catch(() => {}); throw err }
      }
      return describe(ctx)
    },
    async status(input, userId) { return describe(await context(input.draftKey, userId, false)) },
    async save(input, userId) {
      const ctx = await context(input.draftKey, userId), patch = composerPatch(input)
      if (Object.keys(ctx.row.upload_sessions || {}).length) throw error('Finish or remove pending attachments before saving.', 409)
      await claim(ctx)
      try {
        const files = await attachments(ctx)
        const rendered = await inlineMailImages(patch.html)
        const newImages = rendered.attachments.filter(image => !files.some(file => file.isInline && file.name === image.name))
        await checkTotal(ctx,newImages.reduce((total,image) => total + image.size,0))
        for (const { size, ...image } of newImages) await graph({ accessToken: ctx.accessToken, path: messagePath(ctx.row) + '/attachments', method: 'POST', body: image })
        const body = { contentType: 'HTML', content: rendered.html + (ctx.row.quote_html ? `<hr><blockquote>${ctx.row.quote_html}</blockquote>` : '') }
        const { html: _html, ...fields } = patch
        await graph({ accessToken: ctx.accessToken, path: messagePath(ctx.row), method: 'PATCH', body: { ...fields, body } })
        await release(ctx, { reply_html: patch.html, has_reply_content: !!replyText(patch.html) || files.some(f => !f.isInline), last_error: null })
        return { ok: true, state: 'draft' }
      } catch (err) { await release(ctx).catch(() => {}); throw err }
    },
    async addAttachment(input, userId) {
      const ctx = await context(input.draftKey, userId), meta = attachmentMeta(input), bytes = decodeFile(input.contentBytes)
      if (bytes.length !== meta.size || bytes.length >= DIRECT_ATTACHMENT_BYTES) throw error('Use a chunked upload for attachments of 3 MB or larger.')
      await claim(ctx)
      try {
        await checkTotal(ctx, meta.size)
        await graph({ accessToken: ctx.accessToken, path: messagePath(ctx.row) + '/attachments', method: 'POST', body: { '@odata.type': '#microsoft.graph.fileAttachment', name: meta.name, contentType: meta.contentType, contentBytes: input.contentBytes } })
        await release(ctx)
        return { attachments: await attachments(ctx) }
      } catch (err) { await release(ctx).catch(() => {}); throw err }
    },
    async beginUpload(input, userId) {
      const ctx = await context(input.draftKey, userId), meta = attachmentMeta(input)
      if (meta.size < DIRECT_ATTACHMENT_BYTES) throw error('Use a direct upload for files smaller than 3 MB.')
      await claim(ctx)
      try {
        await checkTotal(ctx, meta.size)
        const { data } = await graph({ accessToken: ctx.accessToken, path: messagePath(ctx.row) + '/attachments/createUploadSession', method: 'POST', body: { AttachmentItem: { attachmentType: 'file', name: meta.name, size: meta.size, contentType: meta.contentType } } })
        const uploadKey = randomUUID(), sessions = { ...(ctx.row.upload_sessions || {}), [uploadKey]: { ...meta, url: outlookUploadUrl(data.uploadUrl), expires: data.expirationDateTime, next: 0 } }
        await release(ctx, { upload_sessions: sessions })
        return { uploadKey, offset: 0 }
      } catch (err) { await release(ctx).catch(() => {}); throw err }
    },
    async uploadChunk(input, userId) {
      const ctx = await context(input.draftKey, userId), session = ctx.row.upload_sessions?.[input.uploadKey]
      if (!session || !(Date.parse(session.expires) > Date.now())) throw error('This attachment upload expired. Remove it and select the file again.', 409)
      const bytes = decodeFile(input.contentBytes), offset = Number(input.offset)
      if (!bytes.length || bytes.length > UPLOAD_CHUNK_BYTES || offset !== session.next || offset + bytes.length > session.size) throw error('Invalid or out-of-order attachment chunk.', 409)
      await claim(ctx)
      try {
        const result = await fetchImpl(outlookUploadUrl(session.url), { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(bytes.length), 'Content-Range': `bytes ${offset}-${offset + bytes.length - 1}/${session.size}` }, body: bytes, signal: AbortSignal.timeout(30000), redirect: 'error' })
        if (!result.ok) throw error('Outlook could not accept this attachment chunk. Remove the upload and try the file again.', result.status || 502)
        const sessions = { ...ctx.row.upload_sessions }, next = offset + bytes.length
        if (next === session.size) { if (result.status !== 201) throw error('Outlook did not confirm the completed attachment.', 502); delete sessions[input.uploadKey] }
        else sessions[input.uploadKey] = { ...session, next }
        await release(ctx, { upload_sessions: sessions })
        return { offset: next, complete: next === session.size, ...(next === session.size ? { attachments: await attachments(ctx) } : {}) }
      } catch (err) { await release(ctx).catch(() => {}); throw err }
    },
    async cancelUpload(input, userId) {
      const ctx = await context(input.draftKey, userId), session = ctx.row.upload_sessions?.[input.uploadKey]
      await claim(ctx)
      if (session) await fetchImpl(outlookUploadUrl(session.url), { method: 'DELETE', signal: AbortSignal.timeout(15000), redirect: 'error' }).catch(() => {})
      const sessions = { ...ctx.row.upload_sessions }; delete sessions[input.uploadKey]
      await release(ctx, { upload_sessions: sessions })
      return { attachments: await attachments(ctx) }
    },
    async removeAttachment(input, userId) {
      const ctx = await context(input.draftKey, userId)
      if (!input.attachmentId || String(input.attachmentId).length > 2048) throw error('Choose a valid attachment.')
      await claim(ctx)
      try { await graph({ accessToken: ctx.accessToken, path: messagePath(ctx.row) + '/attachments/' + encodeURIComponent(input.attachmentId), method: 'DELETE' }); await release(ctx); return { attachments: await attachments(ctx) } }
      catch (err) { await release(ctx).catch(() => {}); throw err }
    },
    async send(input, userId) {
      if (input.confirmed !== true || !uuid(input.sendRequestId)) throw error('Use Send after reviewing the reply.')
      const ctx = await context(input.draftKey, userId)
      if (['sending','accepted','uncertain'].includes(ctx.row.state)) return { state: ctx.row.state, error: ctx.row.last_error || '' }
      if (!ctx.canSend) throw error('Reconnect this Outlook mailbox to enable sending. Shared mailboxes also need Send As or Send on behalf permission.', 409, 'EMAIL_RECONNECT_REQUIRED')
      if (ctx.row.state !== 'draft' || Object.keys(ctx.row.upload_sessions || {}).length) throw error('Finish saving the draft and attachments before sending.', 409)
      const { data } = await graph({ accessToken: ctx.accessToken, path: messagePath(ctx.row) })
      if (!data.isDraft) throw error('This message is no longer a draft. Check Sent Items before trying again.', 409)
      if (!data.toRecipients?.length || !ctx.row.has_reply_content) throw error('Add a recipient and a message or attachment, then save before sending.')
      await repo.change(ctx.row.id, userId, { state: 'sending', send_request_id: input.sendRequestId, last_error: null }, 'draft')
      try {
        const result = await graph({ accessToken: ctx.accessToken, path: messagePath(ctx.row) + '/send', method: 'POST' })
        if (result.status !== 202) throw error('Outlook did not confirm submission.', 502)
        await repo.change(ctx.row.id, userId, { state: 'accepted' }, 'sending').catch(() => {})
        return { state: 'accepted' }
      } catch (err) {
        const definite = [400,401,403,413,422,429].includes(Number(err.statusCode))
        await repo.change(ctx.row.id, userId, { state: definite ? 'draft' : 'uncertain', last_error: definite ? 'Outlook rejected the send. Review its permissions and draft before retrying.' : 'Submission outcome is uncertain. Check Outlook Sent Items before sending another reply.' }, 'sending').catch(() => {})
        if (definite) throw error([401,403].includes(Number(err.statusCode)) ? 'Outlook denied sending from this mailbox. Reconnect and verify Send As or Send on behalf permissions.' : 'Outlook rejected the send. The reply remains a draft; check its recipients and attachments.', 409, [401,403].includes(Number(err.statusCode)) ? 'EMAIL_RECONNECT_REQUIRED' : 'EMAIL_SEND_REJECTED')
        return { state: 'uncertain', error: 'Submission outcome is uncertain. Check Outlook Sent Items before sending another reply.' }
      }
    },
    async discard(input, userId) {
      const ctx = await context(input.draftKey, userId)
      await claim(ctx)
      try { await graph({ accessToken: ctx.accessToken, path: messagePath(ctx.row), method: 'DELETE' }); await repo.change(ctx.row.id, userId, { state: 'discarded', upload_sessions: {}, reply_html: '', quote_html: '' }, 'saving'); return { state: 'discarded' } }
      catch (err) { await release(ctx).catch(() => {}); throw err }
    },
  }
}
