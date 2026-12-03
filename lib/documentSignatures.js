import { Buffer } from 'node:buffer'
import process from 'node:process'
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { isIP } from 'node:net'
import { agreementDb } from './feeAgreements.js'
import { notificationStatus, notifyFeeAgreementOwner } from './feeAgreementNotifications.js'
import { createPortalMailer, portalMailFailure } from './portal/mail.js'
import { staffUser } from './portal/staff.js'
import { PORTAL_ORIGIN, fail } from './portal/security.js'
import { DOCUMENT_CONSENT, INVITATION_PROMPT, MAX_PDF_BYTES, SIGNATURE_BUCKET, signingDate, validFields } from '../src/signatures/model.js'
import { signDocumentPdf, validateDocumentSignaturePdf } from './documentSignaturePdf.js'

const table = 'mio_document_signatures'
const listColumns = 'id,matter_id,recipient_kind,recipient_name,recipient_email,document_name,created_at,expires_at,delivery_state,delivery_attempted_at,sent_at,revoked_at,signed_at,notification_state,notification_attempted_at,notification_sent_at'
const signingColumns = listColumns + ',user_id,fields,original_sha256,signed_file'
const pageSize = 30
const unavailable = 'This signing link is invalid or unavailable. Contact the firm for help.'
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value)
const sha256 = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const stamp = () => new Date().toISOString()
const expired = row => Date.parse(row.expires_at) <= Date.now()
const sourcePath = (userId, id) => userId + '/' + id + '/source.pdf'
const clean = value => typeof value === 'string' ? value.trim().normalize('NFC') : ''
const fullName = (first, last) => [clean(first), clean(last)].filter(Boolean).join(' ')
const emailOK = value => value.length <= 254 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value) && !/\p{C}/u.test(value)
const savedFields = fields => fields.map(({ type, page, x, y, width, height }) => ({ type, page, x, y, width, height }))

async function data(operation) {
  const result = await operation
  if (result.error) {
    console.error('Document e-signature storage operation failed', result.error.code || result.error.name || 'error')
    fail('Mio could not access this signature request. Try again.', 503)
  }
  return result.data
}

function linkToken(id, env) {
  const key = env.MIO_FEE_AGREEMENT_LINK_SECRET || env.SUPABASE_SERVICE_ROLE_KEY
  if (!key) fail('Document signing is temporarily unavailable.', 503)
  return createHmac('sha256', key).update('mio:document-signature:v1:' + id).digest('hex')
}

function deliveryState(row) {
  return row.delivery_state === 'sending' &&
    Date.now() - Date.parse(row.delivery_attempted_at) > 120_000 ? 'unconfirmed' : row.delivery_state
}

function summary(row) {
  const result = Object.fromEntries(listColumns.split(',').map(key => [key, row[key]]))
  return { ...result, delivery_state: deliveryState(row), notification_state: notificationStatus(row),
    status: row.revoked_at ? 'voided' : row.signed_at ? 'signed' : expired(row) ? 'expired' :
      row.sent_at ? 'awaiting_signature' : 'unsent' }
}

async function findRequest(db, id, userId) {
  let query = db.from(table).select(userId ? signingColumns + ',subject,message' : signingColumns).eq('id', id)
  if (userId) query = query.eq('user_id', userId)
  return data(query.maybeSingle())
}

function printable(value, max) {
  const text = clean(value)
  return text.length > 0 && text.length <= max && !/\p{C}/u.test(text) ? text : ''
}

async function signerDetails(db, body) {
  const matterId = body.matter_id || null
  let matter
  if (matterId) {
    if (!uuid(matterId)) fail('Select a valid matter.', 400)
    matter = await data(db.from('matters').select('id,clients(first_name,last_name,email)').eq('id', matterId).maybeSingle())
    if (!matter) fail('Matter unavailable.', 404)
  }
  if (!['client', 'non_client'].includes(body.recipient_kind)) fail('Select a signer type.', 400)
  const name = fullName(body.first_name, body.last_name)
  const email = clean(body.email).toLowerCase()
  if (!printable(name, 120) || !emailOK(email) || !clean(body.first_name) ||
      (body.recipient_kind === 'non_client' && !clean(body.last_name))) {
    fail('Enter the signer’s full name and a valid email address.', 400)
  }
  if (body.recipient_kind === 'client') {
    const client = matter?.clients
    if (!client || name !== fullName(client.first_name, client.last_name) || email !== clean(client.email).toLowerCase()) {
      fail('The client’s name or email changed. Reopen the request using the current matter information.', 409)
    }
  }
  return { matter_id: matterId, recipient_kind: body.recipient_kind, recipient_name: name, recipient_email: email }
}

async function unsignedBytes(db, row) {
  const blob = await data(db.storage.from(SIGNATURE_BUCKET).download(sourcePath(row.user_id, row.id)))
  if (!blob || blob.size > MAX_PDF_BYTES) fail('Upload a PDF up to 20 MB.', 422)
  const bytes = Buffer.from(await blob.arrayBuffer())
  if (digest(bytes) !== row.original_sha256) fail('The supplied PDF does not match this request.', 409)
  return bytes
}

function sameRequest(row, body) {
  if (!row || row.original_sha256 !== body.original_sha256 || row.subject !== clean(body.subject) ||
      row.message !== clean(body.message) || row.recipient_email !== clean(body.email).toLowerCase() ||
      row.recipient_name !== fullName(body.first_name, body.last_name) || row.recipient_kind !== body.recipient_kind ||
      row.matter_id !== (body.matter_id || null) || row.document_name !== clean(body.document_name) || !validFields(body.fields) ||
      JSON.stringify(savedFields(row.fields)) !== JSON.stringify(savedFields(body.fields))) {
    fail('A saved request already exists. Check Signature requests before creating another.', 409)
  }
  return row
}

async function prepareRequest(db, user, body) {
  const existing = await findRequest(db, body.id, user.id)
  if (existing) return sameRequest(existing, body)
  const signer = await signerDetails(db, body)
  const documentName = printable(body.document_name, 180)
  const subject = printable(body.subject, 180)
  const message = clean(body.message)
  if (!documentName || !subject || !message || message.length > 6000 || /[^\P{C}\t\r\n]/u.test(message)) {
    fail('Enter a document name, email subject and message.', 400)
  }
  if (!sha256(body.original_sha256) || !validFields(body.fields)) fail('Upload a PDF and place at least one signature box.', 400)
  const row = { id: body.id, user_id: user.id, ...signer, document_name: documentName,
    subject, message, original_sha256: body.original_sha256, fields: savedFields(body.fields) }
  const bytes = await unsignedBytes(db, row)
  try {
    await validateDocumentSignaturePdf(bytes, row.fields, {
      name: row.recipient_name, email: row.recipient_email, date: signingDate(),
    })
  } catch (error) {
    fail(/^(A |The |Upload )/.test(error.message || '') ? error.message : 'Mio could not prepare this PDF. Use an unlocked PDF.', 422)
  }
  await data(db.from(table).upsert(row, { onConflict: 'id', ignoreDuplicates: true }))
  return sameRequest(await findRequest(db, body.id, user.id), body)
}

async function sendRequest(db, user, row, { env, send, verified }) {
  if (row.sent_at || row.signed_at) return { request: summary(row) }
  if (row.revoked_at || expired(row)) fail('This signature request is no longer active.', 409)
  const current = deliveryState(row)
  if (current === 'sending') fail('This email is already being sent. Refresh its status before retrying.', 409)
  if (current === 'unconfirmed' && !verified) fail('Check Outlook Sent Items before retrying this email.', 409)
  const link = PORTAL_ORIGIN + '/?sign-document=' + row.id + '#' + linkToken(row.id, env)
  const attempt = stamp()
  let query = db.from(table).update({ delivery_state: 'sending', delivery_attempted_at: attempt })
    .eq('id', row.id).eq('user_id', user.id).eq('delivery_state', row.delivery_state)
    .is('sent_at', null).is('signed_at', null).is('revoked_at', null).gt('expires_at', attempt)
  if (row.delivery_attempted_at) query = query.eq('delivery_attempted_at', row.delivery_attempted_at)
  if (!await data(query.select('id').maybeSingle())) fail('This request changed. Refresh before retrying.', 409)

  let outcome = 'sent'
  let errorMessage
  try {
    await send({ staffId: user.id, ownerEmail: user.email, recipient: row.recipient_email,
      subject: row.subject, content: row.message + '\n\n' + INVITATION_PROMPT + '\n' + link })
  } catch (error) {
    const rejected = (String(error.code || '').startsWith('PORTAL_MAIL_') && error.code !== 'PORTAL_MAIL_UNCONFIRMED') ||
      (error.statusCode >= 400 && error.statusCode < 500 && error.statusCode !== 408)
    outcome = rejected ? 'failed' : 'unconfirmed'
    errorMessage = rejected ? portalMailFailure(error).message :
      'Microsoft did not confirm sending. Check Outlook Sent Items before retrying.'
  }
  const update = { delivery_state: outcome, ...(outcome === 'sent' ? { sent_at: stamp() } : {}) }
  const recorded = await data(db.from(table).update(update).eq('id', row.id).eq('delivery_attempted_at', attempt)
    .select(listColumns).maybeSingle())
  if (!recorded) fail('The email result could not be recorded. Check Outlook Sent Items.', 409)
  return { request: summary(recorded), error: errorMessage }
}

async function downloadSigned(db, row) {
  if (!row.signed_file) fail('This document has not been signed.', 409)
  const download = row.document_name.replace(/[/:*?"<>|\\]/g, '_').replace(/\.pdf$/i, '') + ' - signed.pdf'
  const link = await data(db.storage.from(SIGNATURE_BUCKET).createSignedUrl(row.signed_file, 300, { download }))
  return { status: 'signed', signed_at: row.signed_at, download_url: link.signedUrl }
}

async function publicAction(db, req, body, env, notify) {
  const { action, id, token } = body
  if (!uuid(id) || !sha256(token) ||
    !timingSafeEqual(Buffer.from(token, 'hex'), Buffer.from(linkToken(id, env), 'hex'))) fail(unavailable, 404)
  const row = await findRequest(db, id)
  if (!row || row.revoked_at || !row.delivery_attempted_at || ['failed', 'pending'].includes(row.delivery_state)) fail(unavailable, 404)
  if (expired(row)) fail('This signing link expired. Contact the firm for help.', 410)
  if (row.signed_at) return downloadSigned(db, row)
  const started = new Date()
  const date = signingDate(started)
  if (action === 'load') {
    const preview = await data(db.storage.from(SIGNATURE_BUCKET).createSignedUrl(sourcePath(row.user_id, id), 1800))
    return { status: 'awaiting_signature', document_url: preview.signedUrl, document_name: row.document_name,
      name: row.recipient_name, email: row.recipient_email, date, fields: row.fields,
      original_sha256: row.original_sha256, consent: DOCUMENT_CONSENT }
  }
  const name = printable(body.name, 120)
  if (body.consent !== true || name.length < 2) fail('Enter your full name and confirm that you intend to sign.', 400)
  if (body.original_sha256 !== row.original_sha256 || body.date !== date) fail('Refresh the page and review the document again before signing.', 409)

  const bytes = await unsignedBytes(db, row)
  const ip = String(req.headers?.['x-vercel-proxied-for'] || '').split(',')[0].trim()
  const evidence = { id, recipient_email: row.recipient_email, typed_name: name, signed_at: started.toISOString(),
    consent: DOCUMENT_CONSENT, original_sha256: row.original_sha256, access_method: 'private_email_link',
    ip: isIP(ip) ? ip : null, user_agent: String(req.headers?.['user-agent'] || '').slice(0, 512) }
  let signed
  try {
    signed = await signDocumentPdf(bytes, row.fields, {
      name: row.recipient_name, email: row.recipient_email, date, signature: name,
    }, evidence)
  } catch (error) {
    if (error.message?.startsWith('The signature field')) fail('Your typed name does not fit the signature box. Contact the firm to adjust it.', 422)
    fail('Mio could not sign this PDF. Contact the firm for help.', 422)
  }
  const path = row.user_id + '/' + id + '/signed-' + randomUUID() + '.pdf'
  const storage = db.storage.from(SIGNATURE_BUCKET)
  await data(storage.upload(path, signed, { contentType: 'application/pdf' }))
  const committed = await data(db.from(table).update({ signed_at: evidence.signed_at, signed_file: path,
    signed_sha256: digest(signed), evidence }).eq('id', id).is('signed_at', null).is('revoked_at', null)
    .gt('expires_at', stamp()).select(signingColumns).maybeSingle())
  if (!committed) {
    await storage.remove([path])
    const latest = await findRequest(db, id)
    if (latest?.signed_at) return downloadSigned(db, latest)
    fail(unavailable, 409)
  }
  try { await notify(db, committed, { document: true }) }
  catch (error) { console.warn('Could not record document completion email', error.code || error.name || 'error') }
  return downloadSigned(db, committed)
}

export function createDocumentSignatureHandler({ db: providedDb, authenticate = staffUser,
  env = process.env, send: providedSend, notify = notifyFeeAgreementOwner } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    try {
      if (req.method !== 'POST' || !/^application\/json(?:\s*;|$)/i.test(req.headers?.['content-type'] || '')) fail('Use a JSON POST request.', 405)
      const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {})
      if (raw.length > 32000) fail('Request is too large.', 413)
      let body
      try { body = JSON.parse(raw) } catch { fail('Invalid JSON request.', 400) }
      if (!body || typeof body !== 'object') fail('Invalid request.', 400)
      const { action, id } = body
      const db = providedDb || agreementDb()
      if (action === 'load' || action === 'sign') return res.status(200).json(await publicAction(db, req, body, env, notify))

      const user = await authenticate(db, req)
      if (action === 'list') {
        const offset = Number(body.offset || 0)
        if (!Number.isSafeInteger(offset) || offset < 0 || offset > 30000) fail('Invalid page.', 400)
        let query = db.from(table).select(listColumns).eq('user_id', user.id)
        if (body.matter_id) {
          if (!uuid(body.matter_id)) fail('Invalid matter.', 400)
          query = query.eq('matter_id', body.matter_id)
        }
        const rows = await data(query.order('created_at', { ascending: false }).order('id', { ascending: false }).range(offset, offset + pageSize))
        return res.status(200).json({ requests: rows.slice(0, pageSize).map(summary), more: rows.length > pageSize, page_size: pageSize })
      }
      if (!uuid(id)) fail('Invalid request ID.', 400)
      if (action === 'upload') {
        const result = await data(db.storage.from(SIGNATURE_BUCKET).createSignedUploadUrl(sourcePath(user.id, id), { upsert: false }))
        return res.status(200).json({ path: result.path, token: result.token })
      }
      const row = action === 'send' ? await prepareRequest(db, user, body) : await findRequest(db, id, user.id)
      if (!row) fail('Signature request unavailable.', 404)
      const send = providedSend || createPortalMailer({ db, env }).sendStaffMail
      if (action === 'send' || action === 'retry') {
        return res.status(200).json(await sendRequest(db, user, row, { env, send, verified: action === 'retry' && body.verified === true }))
      }
      if (action === 'download') return res.status(200).json(await downloadSigned(db, row))
      if (action === 'retry_notification') {
        const state = await notify(db, row, { document: true, retryUnconfirmed: body.verified === true })
        return res.status(200).json({ notification_state: state })
      }
      if (action === 'void') {
        const result = await data(db.from(table).update({ revoked_at: stamp() }).eq('id', id).eq('user_id', user.id)
          .is('signed_at', null).is('revoked_at', null)
          .or('delivery_state.neq.sending,delivery_attempted_at.lt.' + new Date(Date.now() - 120_000).toISOString())
          .select('id').maybeSingle())
        if (!result) fail('The request is signed, already voided, or has a send in progress.', 409)
        return res.status(200).json({ ok: true })
      }
      fail('Unknown signature action.', 400)
    } catch (error) {
      return res.status(error.status || 500).json({ error: error.status ? error.message : 'Mio could not complete the signature request. Try again.' })
    }
  }
}

export default createDocumentSignatureHandler()
