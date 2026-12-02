import { createClient } from '@supabase/supabase-js'
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { isIP } from 'node:net'
import { PUBLIC_SUPABASE_URL } from '../src/mioSupabasePublic.js'
import { PORTAL_ORIGIN } from './portal/security.js'
import { consentText, prepareFeeAgreementPdf, signFeeAgreementPdf } from './feeAgreementPdf.js'

import { notificationStatus, notifyFeeAgreementOwner } from './feeAgreementNotifications.js'

const table = 'mio_fee_agreement_signatures'
const bucket = 'mio-fee-agreements'
const agreementColumns = 'id,matter_id,user_id,recipient_email,recipient_name,subject,message,signature_fields,original_sha256,created_at,expires_at,sent_at,signed_at,revoked_at,signed_file,signed_sha256,notification_state,notification_attempted_at,notification_sent_at'
const fail = (message, status) => { throw Object.assign(new Error(message), { status }) }
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const originalPath = id => id + '/agreement.pdf'
const isUuid = id => /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id)

export async function agreementData(request) {
  const { data, error } = await request
  if (error) {
    console.error('Fee agreement storage operation failed', error.code || error.name || 'unknown')
    fail('Mio could not access the fee agreement. Try again.', 503)
  }
  return data
}

export function agreementDb() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!key) fail('Fee agreement signing is unavailable. Contact the firm.', 503)
  return createClient(process.env.SUPABASE_URL || PUBLIC_SUPABASE_URL, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

function linkToken(id) {
  const key = process.env.MIO_FEE_AGREEMENT_LINK_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!key) fail('Fee agreement signing is unavailable. Contact the firm.', 503)
  return createHmac('sha256', key).update('mio:fee-agreement:v1:' + id).digest('hex')
}

export function agreementLink(agreement) {
  return PORTAL_ORIGIN + '/?sign-agreement=' + agreement.id + '#' + linkToken(agreement.id)
}

export function agreementStatus(agreement) {
  if (agreement.revoked_at) return 'revoked'
  if (agreement.signed_at) return 'signed'
  return Date.parse(agreement.expires_at) <= Date.now() ? 'expired' : 'awaiting_signature'
}

export function agreementWorkflowState(agreement) {
  return {
    id: agreement.id, provider: 'mio', status: agreementStatus(agreement),
    sent_at: agreement.sent_at, signed_at: agreement.signed_at,
    ...(agreement.signed_at ? { notification_status: notificationStatus(agreement), notification_sent_at: agreement.notification_sent_at } : {}),
    audit: [
      { action: 'Prepared', at: agreement.created_at },
      ...(agreement.sent_at ? [{ action: 'Sent', at: agreement.sent_at, by: agreement.recipient_email }] : []),
      ...(agreement.signed_at ? [{ action: 'Signed', at: agreement.signed_at, by: agreement.recipient_email }] : []),
    ],
  }
}

export async function readAgreement(db, id, { matterId, userId } = {}) {
  if (!isUuid(String(id))) fail('Fee agreement not available.', 404)
  let query = db.from(table).select(agreementColumns).eq('id', id)
  if (matterId) query = query.eq('matter_id', matterId)
  if (userId) query = query.eq('user_id', userId)
  const row = await agreementData(query.maybeSingle())
  if (!row) fail('Fee agreement not available.', 404)
  return row
}

export async function createAgreement(db, workflow, { pdf, fields, values, email, name, subject, message }) {
  let prepared
  try { prepared = await prepareFeeAgreementPdf(pdf, fields, values) }
  catch (error) { fail(error.message, 422) }
  const id = randomUUID()
  const path = originalPath(id)
  await agreementData(db.storage.from(bucket).upload(path, prepared.bytes, { contentType: 'application/pdf' }))
  const created = await agreementData(db.rpc('mio_fee_agreement_create', {
    p_agreement: {
      id, matter_id: workflow.matter_id, user_id: workflow.user_id, recipient_email: email,
      recipient_name: name, subject, message, signature_fields: prepared.signatureFields,
      original_sha256: hash(prepared.bytes),
    },
    p_revision: workflow.revision,
  }))
  if (!created) {
    await db.storage.from(bucket).remove([path])
    fail('The workflow changed in another window. Reload and review the fee agreement.', 409)
  }
  return readAgreement(db, id, { matterId: workflow.matter_id, userId: workflow.user_id })
}

export async function agreementDownload(db, agreement, { signed = true } = {}) {
  const path = signed ? agreement.signed_file : originalPath(agreement.id)
  if (!path) fail('The fee agreement has not been signed yet.', 409)
  const link = await agreementData(db.storage.from(bucket).createSignedUrl(path, 300, {
    download: signed ? 'signed-fee-agreement.pdf' : 'fee-agreement.pdf',
  }))
  return link.signedUrl
}

export async function recordAgreementEvent(db, agreement, kind, details = {}) {
  return agreementData(db.rpc('mio_fee_agreement_event', { p_id: agreement.id, p_kind: kind, ...details }))
}

export async function clientAgreement(req, body, providedDb, notify = notifyFeeAgreementOwner) {
  const { action, id, token } = body
  const generic = 'This signing link is invalid or unavailable. Contact the firm for help.'
  if (!['agreement_load', 'agreement_sign'].includes(action) ||
      !isUuid(String(id)) || !/^[a-f0-9]{64}$/.test(String(token)) ||
      !timingSafeEqual(Buffer.from(token, 'hex'), Buffer.from(linkToken(id), 'hex'))) fail(generic, 404)

  const db = providedDb || agreementDb()
  const agreement = await readAgreement(db, id)
  const status = agreementStatus(agreement)
  if (status === 'revoked') fail(generic, 404)
  if (Date.parse(agreement.expires_at) <= Date.now()) fail('This signing link expired. Contact the firm for a new agreement.', 410)
  if (status === 'signed') {
    return { status, signed_at: agreement.signed_at, download_url: await agreementDownload(db, agreement) }
  }

  if (action === 'agreement_load') {
    const preview = await agreementData(db.storage.from(bucket).createSignedUrl(originalPath(id), 1800))
    return { status, name: agreement.recipient_name, document_url: preview.signedUrl,
      original_sha256: agreement.original_sha256, consent: consentText }
  }

  const name = typeof body.name === 'string' ? body.name.trim().normalize('NFC') : ''
  if (body.consent !== true || name.length < 2 || name.length > 100 || /[\p{C}\r\n]/u.test(name)) {
    fail('Enter your full name and confirm that you intend to sign.', 400)
  }
  if (body.original_sha256 !== agreement.original_sha256) fail('Reload and review the agreement before signing.', 409)
  const original = await agreementData(db.storage.from(bucket).download(originalPath(id)))
  const bytes = Buffer.from(await original.arrayBuffer())
  if (hash(bytes) !== agreement.original_sha256) fail('Mio could not verify the agreement file. Contact the firm.', 409)

  const ip = String(req.headers['x-vercel-proxied-for'] || '').split(',')[0].trim()
  const evidence = {
    id, recipient_email: agreement.recipient_email, typed_name: name, signed_at: new Date().toISOString(),
    consent: consentText, original_sha256: agreement.original_sha256, access_method: 'private_email_link',
    ip: isIP(ip) ? ip : null, user_agent: String(req.headers['user-agent'] || '').slice(0, 512),
  }
  let signed
  try { signed = await signFeeAgreementPdf(bytes, agreement.signature_fields, evidence) }
  catch (error) { fail(error.message, 422) }
  const path = id + '/signed-' + randomUUID() + '.pdf'
  await agreementData(db.storage.from(bucket).upload(path, signed, { contentType: 'application/pdf' }))
  const committed = await recordAgreementEvent(db, agreement, 'signed', {
    p_signed_at: evidence.signed_at, p_file: path, p_sha256: hash(signed), p_evidence: evidence,
  })
  if (!committed) {
    await db.storage.from(bucket).remove([path])
    const latest = await readAgreement(db, id)
    if (!latest.signed_at) fail('The agreement is no longer available for signature. Contact the firm.', 409)
    return { status: 'signed', signed_at: latest.signed_at, download_url: await agreementDownload(db, latest) }
  }
  try { await notify(db, { ...agreement, signed_at: evidence.signed_at }) }
  catch (error) { console.warn('Could not record fee agreement completion email', error.code || error.name || 'error') }
  return { status: 'signed', signed_at: evidence.signed_at,
    download_url: await agreementDownload(db, { signed_file: path }) }
}
