import { outlookUploadUrl } from '../email/replyModel.js'
import { messageWithSignature } from '../email/signatureModel.js'
import { loadServerSignature } from '../email/signatureServer.js'
import { createEmailTokenStore } from '../email/tokenStore.js'
import { usableEmailToken } from '../email/connection.js'

export const DIRECT_SIGNED_ATTACHMENT_BYTES = 3 * 1024 * 1024
const CHUNK_BYTES = 3 * 1024 * 1024 // Outlook requires each upload range to be under 4 MB.
const error = (message, code) => Object.assign(new Error(message), { code })

export function graphFile(attachment) {
  return { '@odata.type': '#microsoft.graph.fileAttachment', name: attachment.name,
    contentType: 'application/pdf', contentBytes: Buffer.from(attachment.bytes).toString('base64') }
}

export async function connectedDraftToken(db, env, staffId, ownerEmail) {
  try {
    const store = createEmailTokenStore({ supabase: db, env })
    const token = await usableEmailToken(store, staffId, ownerEmail, { env })
    const scopes = new Set((token?.scopes || []).map(scope => scope.toLowerCase().replace(/^https:\/\/graph\.microsoft\.com\//, '')))
    if (token?.accessToken && (scopes.has('mail.readwrite') || scopes.has('mail.readwrite.shared')) &&
        (scopes.has('mail.send') || scopes.has('mail.send.shared'))) return token.accessToken
  } catch { /* The completion notice can still be delivered using the portal connection. */ }
  throw error('Connect your own mailbox in Email Dashboard to send large signed PDF attachments.', 'PORTAL_MAIL_ATTACHMENT_CONNECTION')
}

// A large PDF cannot be embedded in Graph sendMail's JSON request. Create a
// draft in the verified owner's mailbox, upload the actual bytes, then send.
export async function sendLargeSignedNotice({ db, env, staffId, ownerEmail, message, attachment, graph,
  fetchImpl = fetch, getToken = connectedDraftToken,
  prepareMessage = async value => messageWithSignature(value, await loadServerSignature(ownerEmail, { db, env })) }) {
  const accessToken = await getToken(db, env, staffId, ownerEmail)
  const mailbox = '/users/' + encodeURIComponent(ownerEmail)
  let draftPath
  try {
    const { attachments = [], ...prepared } = await prepareMessage(message)
    const draft = await graph({ accessToken, path: mailbox + '/messages', method: 'POST', body: prepared })
    if (draft.status !== 201 || !draft.data?.id) throw new Error('Outlook did not create a draft.')
    draftPath = mailbox + '/messages/' + encodeURIComponent(draft.data.id)
    for (const inline of attachments) {
      await graph({ accessToken, path: draftPath + '/attachments', method: 'POST', body: inline })
    }
    const { data } = await graph({ accessToken, path: draftPath + '/attachments/createUploadSession', method: 'POST',
      body: { AttachmentItem: { attachmentType: 'file', name: attachment.name, size: attachment.bytes.length,
        contentType: 'application/pdf' } } })
    const uploadUrl = outlookUploadUrl(data.uploadUrl)
    for (let start = 0; start < attachment.bytes.length; start += CHUNK_BYTES) {
      const end = Math.min(start + CHUNK_BYTES, attachment.bytes.length)
      const response = await fetchImpl(uploadUrl, { method: 'PUT', redirect: 'error',
        headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(end - start),
          'Content-Range': `bytes ${start}-${end - 1}/${attachment.bytes.length}` },
        body: attachment.bytes.subarray(start, end), signal: AbortSignal.timeout(20000) })
      if (response.status !== (end === attachment.bytes.length ? 201 : 200)) {
        throw new Error('Outlook did not confirm the attachment upload.')
      }
    }
  } catch {
    if (draftPath) await graph({ accessToken, path: draftPath, method: 'DELETE' }).catch(() => {})
    throw error('Outlook could not prepare the signed PDF attachment.', 'PORTAL_MAIL_ATTACHMENT_PREPARE')
  }
  // A network error here is ambiguous: never send a second notice automatically.
  const result = await graph({ accessToken, path: draftPath + '/send', method: 'POST' })
  if (result.status !== 202) throw error('Outlook did not confirm accepting the completion email.', 'PORTAL_MAIL_UNCONFIRMED')
}
