import { createPortalMailer } from './portal/mail.js'
import { PORTAL_ORIGIN } from './portal/security.js'
import { SIGNATURE_BUCKET } from '../src/signatures/model.js'
import { Buffer } from 'node:buffer'

export function notificationStatus(agreement) {
  if (agreement.notification_state === 'sending' &&
      Date.now() - Date.parse(agreement.notification_attempted_at) > 120_000) return 'unconfirmed'
  return agreement.notification_state || 'pending'
}

export async function notifyFeeAgreementOwner(db, agreement, { retryUnconfirmed = false, send, document = false } = {}) {
  const table = document ? 'mio_document_signatures' : 'mio_fee_agreement_signatures'
  const attempt = new Date().toISOString()
  const status = notificationStatus(agreement)
  const allowed = status === 'pending' || status === 'failed' || (status === 'unconfirmed' && retryUnconfirmed)
  if (!agreement.signed_at || !allowed) return status

  let query = db.from(table).update({ notification_state: 'sending', notification_attempted_at: attempt })
    .eq('id', agreement.id).eq('user_id', agreement.user_id).eq('signed_at', agreement.signed_at)
    .eq('notification_state', agreement.notification_state)
  if (agreement.notification_attempted_at) query = query.eq('notification_attempted_at', agreement.notification_attempted_at)
  const claim = await query.select('id').maybeSingle()
  if (claim.error) throw claim.error
  if (!claim.data) return 'sending'

  let outcome = 'failed'
  let attemptingDelivery = false
  try {
    const { data, error } = await db.auth.admin.getUserById(agreement.user_id)
    if (error) throw error
    const email = String(data?.user?.email || '').toLowerCase()
    if (!data?.user?.email_confirmed_at || !email.endsWith('@beveridgelawfirm.com')) {
      throw new Error('Firm signing-notification mailbox is unavailable.')
    }
    const client = String(agreement.recipient_name || 'Client').replace(/[\p{C}\r\n]/gu, ' ').trim()
    const multiple = document && agreement.signers?.length > 1
    const signed = new Intl.DateTimeFormat('en-US', {
      dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Chicago',
    }).format(new Date(agreement.signed_at))
    const deliver = send || createPortalMailer({ db }).sendStaffNotice
    let attachment
    if (document) {
      // Attach the immutable final PDF, not the original or a partial copy.
      if (!agreement.signed_file?.startsWith(agreement.user_id + '/' + agreement.id + '/signed-')) {
        throw new Error('The final signed PDF is unavailable.')
      }
      const { data: file, error: fileError } = await db.storage.from(SIGNATURE_BUCKET).download(agreement.signed_file)
      if (fileError || !file?.size) throw new Error('Could not retrieve the final signed PDF.')
      const name = String(agreement.document_name || 'Document').replace(/[\x00-\x1f/:*?"<>|\\]/g, '_').replace(/\.pdf$/i, '').slice(0, 180)
      attachment = { name: name + ' - signed.pdf', bytes: Buffer.from(await file.arrayBuffer()) }
    }
    const message = {
      staffId: agreement.user_id, ownerEmail: email,
      subject: multiple ? 'Document fully signed — ' + agreement.document_name :
        (document ? 'Document signed — ' : 'Fee agreement signed — ') + client,
      content: document
        ? (multiple ? 'All signers completed ' : client + ' signed ') + agreement.document_name + ' on ' + signed + ' Central.\n\n' +
          'The signed PDF is attached. You can also open E-signatures in Mio to download it.\n' + PORTAL_ORIGIN + '/#e_signatures'
        : client + ' signed the fee agreement on ' + signed + ' Central.\n\n' +
          'In Mio, open the matter’s Fee agreement tab and select Download signed PDF.\n' + PORTAL_ORIGIN + '/#matters',
      ...(attachment ? { attachment } : {}),
    }
    attemptingDelivery = true
    try {
      await deliver(message)
    } catch (error) {
      // No send was attempted when the extra large-file permission was missing.
      // Retain the existing notification and tell the owner how to enable attachments.
      if (!attachment || error.code !== 'PORTAL_MAIL_ATTACHMENT_CONNECTION') throw error
      const { attachment: _attachment, ...fallback } = message
      await deliver({ ...fallback, content: fallback.content.replace(
        'The signed PDF is attached. You can also open E-signatures in Mio to download it.',
        'This PDF is too large for the current email connection. Open E-signatures in Mio to download it. Connect your own mailbox in Email Dashboard to enable large PDF attachments.') })
    }
    outcome = 'sent'
  } catch (error) {
    const rejected = String(error.code || '').startsWith('PORTAL_MAIL_') && error.code !== 'PORTAL_MAIL_UNCONFIRMED' ||
      error.statusCode >= 400 && error.statusCode < 500
    if (attemptingDelivery && !rejected) outcome = 'unconfirmed'
    console.warn('Fee agreement completion email', outcome, error.code || error.name || 'error')
  }

  const result = await db.from(table).update({
    notification_state: outcome,
    ...(outcome === 'sent' ? { notification_sent_at: new Date().toISOString() } : {}),
  }).eq('id', agreement.id).eq('notification_state', 'sending').eq('notification_attempted_at', attempt)
  if (result.error) throw result.error
  return outcome
}
