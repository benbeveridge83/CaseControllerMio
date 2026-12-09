import { Buffer } from 'node:buffer'
import process from 'node:process'
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { isIP } from 'node:net'
import { agreementDb } from './feeAgreements.js'
import { notificationStatus, notifyFeeAgreementOwner } from './feeAgreementNotifications.js'
import { createPortalMailer, portalMailFailure } from './portal/mail.js'
import { staffUser } from './portal/staff.js'
import { PORTAL_ORIGIN, fail } from './portal/security.js'
import { DOCUMENT_CONSENT, INVITATION_PROMPT, MAX_PDF_BYTES, MAX_SIGNERS, SIGNATURE_BUCKET, signingDate, validAssignedFields, validFields } from '../src/signatures/model.js'
import { validSignatureDrawing } from '../src/signatures/signatureDrawing.js'
import { signDocumentPdf, signDocumentPdfForSigners, validateDocumentSignaturePdf, validateDocumentSignatureSets } from './documentSignaturePdf.js'

const table = 'mio_document_signatures'
const listColumns = 'id,matter_id,recipient_kind,recipient_name,recipient_email,document_name,created_at,expires_at,delivery_state,delivery_attempted_at,sent_at,revoked_at,signed_at,notification_state,notification_attempted_at,notification_sent_at'
const summaryColumns = listColumns + ',signers'
const signingColumns = summaryColumns + ',user_id,fields,original_sha256,signed_file,signers_revision,subject,message'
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
const savedFields = fields => fields.map(({ type, page, x, y, width, height, signer_id }) =>
  ({ type, page, x, y, width, height, ...(signer_id ? { signer_id } : {}) }))
const assignedFields = (row, signer) => row.fields.filter(field => field.signer_id === signer.id)

async function data(operation) {
  const result = await operation
  if (result.error) {
    console.error('Document e-signature storage operation failed', result.error.code || result.error.name || 'error')
    fail('Mio could not access this signature request. Try again.', 503)
  }
  return result.data
}

function linkToken(id, env, signerId) {
  const key = env.MIO_FEE_AGREEMENT_LINK_SECRET || env.SUPABASE_SERVICE_ROLE_KEY
  if (!key) fail('Document signing is temporarily unavailable.', 503)
  const input = signerId ? 'mio:document-signature:signer:v1:' + id + ':' + signerId : 'mio:document-signature:v1:' + id
  return createHmac('sha256', key).update(input).digest('hex')
}

function deliveryState(row) {
  return row.delivery_state === 'sending' &&
    Date.now() - Date.parse(row.delivery_attempted_at) > 120_000 ? 'unconfirmed' : row.delivery_state
}

const allSigned = row => row.signers?.every(signer => signer.signed_at)

function summary(row) {
  const result = Object.fromEntries(listColumns.split(',').map(key => [key, row[key]]))
  const signers = row.signers?.map(({ id, recipient_kind, recipient_name, recipient_email, sent_at, signed_at, delivery_state, delivery_attempted_at }) =>
    ({ id, recipient_kind, recipient_name, recipient_email, sent_at, signed_at,
      delivery_state: deliveryState({ delivery_state, delivery_attempted_at }) }))
  const started = row.sent_at || signers?.some(signer => signer.sent_at || signer.signed_at ||
    ['sending', 'unconfirmed'].includes(signer.delivery_state))
  return { ...result, ...(signers ? { signers } : {}), delivery_state: deliveryState(row), notification_state: notificationStatus(row),
    status: row.revoked_at ? 'voided' : row.signed_at ? 'signed' : allSigned(row) ? 'preparing_pdf' :
      expired(row) ? 'expired' : started ? 'awaiting_signature' : 'unsent' }
}

async function findRequest(db, id, userId) {
  let query = db.from(table).select(signingColumns).eq('id', id)
  if (userId) query = query.eq('user_id', userId)
  return data(query.maybeSingle())
}

function printable(value, max) {
  const text = clean(value)
  return text.length > 0 && text.length <= max && !/\p{C}/u.test(text) ? text : ''
}

async function getMatter(db, matterId) {
  if (!matterId) return null
  if (!uuid(matterId)) fail('Select a valid matter.', 400)
  const matter = await data(db.from('matters').select('id,clients(first_name,last_name,email)').eq('id', matterId).maybeSingle())
  if (!matter) fail('Matter unavailable.', 404)
  return matter
}

function signerIdentity(body) {
  if (!body || !['client', 'non_client', 'party'].includes(body.recipient_kind)) fail('Select a signer type.', 400)
  const name = body.recipient_kind === 'party' ? clean(body.name) : fullName(body.first_name, body.last_name)
  const email = clean(body.email).toLowerCase()
  if (!printable(name, 120) || !emailOK(email) ||
      (body.recipient_kind !== 'party' && !clean(body.first_name)) ||
      (body.recipient_kind === 'non_client' && !clean(body.last_name))) {
    fail('Enter the signer’s full name and a valid email address.', 400)
  }
  return { recipient_kind: body.recipient_kind, recipient_name: name, recipient_email: email }
}

function checkMatterSigner(signer, matter) {
  if (signer.recipient_kind === 'party' && !matter) fail('Select the listed party’s matter.', 400)
  if (signer.recipient_kind !== 'client') return
  const client = matter?.clients
  if (!client || signer.recipient_name !== fullName(client.first_name, client.last_name) ||
      signer.recipient_email !== clean(client.email).toLowerCase()) {
    fail('The client’s name or email changed. Reopen the request using the current matter information.', 409)
  }
}

async function unsignedBytes(db, row) {
  const blob = await data(db.storage.from(SIGNATURE_BUCKET).download(sourcePath(row.user_id, row.id)))
  if (!blob || blob.size > MAX_PDF_BYTES) fail('Upload a PDF up to 20 MB.', 422)
  const bytes = Buffer.from(await blob.arrayBuffer())
  if (digest(bytes) !== row.original_sha256) fail('The supplied PDF does not match this request.', 409)
  return bytes
}

function identitySnapshot(signers) {
  return JSON.stringify(signers.map(({ id, recipient_kind, recipient_name, recipient_email }) =>
    ({ id, recipient_kind, recipient_name, recipient_email })))
}

function sameRequest(row, draft) {
  if (!row || ['original_sha256', 'subject', 'message', 'matter_id', 'document_name', 'recipient_kind', 'recipient_name', 'recipient_email']
    .some(key => row[key] !== draft[key]) || identitySnapshot(row.signers || []) !== identitySnapshot(draft.signers || []) ||
    JSON.stringify(savedFields(row.fields)) !== JSON.stringify(draft.fields)) {
    fail('A saved request already exists. Check Signature requests before creating another.', 409)
  }
  return row
}

function signerValues(signer, evidence) {
  return { name: signer.recipient_name, email: signer.recipient_email,
    date: signingDate(evidence ? new Date(evidence.signed_at) : new Date()), signature: evidence?.typed_name, drawing: evidence?.drawing }
}

async function prepareRequest(db, user, body) {
  const documentName = printable(body.document_name, 180)
  const subject = printable(body.subject, 180)
  const message = clean(body.message)
  if (!documentName || !subject || !message || message.length > 6000 || /[^\P{C}\t\r\n]/u.test(message)) {
    fail('Enter a document name, email subject and message.', 400)
  }
  if (!sha256(body.original_sha256) || !validFields(body.fields)) fail('Upload a PDF and place at least one signature box.', 400)
  if (body.signers !== undefined && (!Array.isArray(body.signers) || !body.signers.length ||
      body.signers.length > MAX_SIGNERS || body.signers.some(signer => !uuid(signer?.id)))) {
    fail('Choose valid signers for this request.', 400)
  }
  const signers = body.signers?.map(signer => ({ id: signer.id, ...signerIdentity(signer), delivery_state: 'pending' }))
  if (signers && !validAssignedFields(body.fields, signers)) fail('Place a signature box for every signer.', 400)
  const first = signers?.[0] || signerIdentity(body)
  const row = { id: body.id, user_id: user.id, matter_id: body.matter_id || null,
    recipient_kind: first.recipient_kind === 'party' ? 'non_client' : first.recipient_kind,
    recipient_name: first.recipient_name, recipient_email: first.recipient_email, document_name: documentName,
    subject, message, original_sha256: body.original_sha256, fields: savedFields(body.fields),
    ...(signers ? { signers } : {}) }
  const existing = await findRequest(db, body.id, user.id)
  if (existing) return sameRequest(existing, row)
  const matter = await getMatter(db, row.matter_id)
  for (const signer of signers || [first]) checkMatterSigner(signer, matter)
  const bytes = await unsignedBytes(db, row)
  try {
    const sets = signers
      ? signers.map(signer => ({ fields: assignedFields(row, signer), values: signerValues(signer) }))
      : [{ fields: row.fields, values: signerValues(first) }]
    await validateDocumentSignatureSets(bytes, sets)
  } catch (error) {
    fail(/^(A |The |Upload )/.test(error.message || '') ? error.message : 'Mio could not prepare this PDF. Use an unlocked PDF.', 422)
  }
  await data(db.from(table).upsert(row, { onConflict: 'id', ignoreDuplicates: true }))
  return sameRequest(await findRequest(db, body.id, user.id), row)
}

async function deliverInvite(send, user, row, signer, env) {
  const suffix = row.signers ? '&signer=' + signer.id : ''
  const link = PORTAL_ORIGIN + '/?sign-document=' + row.id + suffix + '#' + linkToken(row.id, env, suffix ? signer.id : undefined)
  try {
    await send({ staffId: user.id, ownerEmail: user.email, recipient: signer.recipient_email,
      subject: row.subject, content: row.message + '\n\n' + INVITATION_PROMPT + '\n' + link })
    return { state: 'sent', sentAt: stamp() }
  } catch (error) {
    const rejected = (String(error.code || '').startsWith('PORTAL_MAIL_') && error.code !== 'PORTAL_MAIL_UNCONFIRMED') ||
      (error.statusCode >= 400 && error.statusCode < 500 && error.statusCode !== 408)
    return { state: rejected ? 'failed' : 'unconfirmed', error: rejected ? portalMailFailure(error).message :
      'Microsoft did not confirm sending. Check Outlook Sent Items before retrying.' }
  }
}

async function sendRequest(db, user, row, { env, send, verified }) {
  if (row.sent_at || row.signed_at) return { request: summary(row) }
  if (row.revoked_at || expired(row)) fail('This signature request is no longer active.', 409)
  const current = deliveryState(row)
  if (current === 'sending') fail('This email is already being sent. Refresh its status before retrying.', 409)
  if (current === 'unconfirmed' && !verified) fail('Check Outlook Sent Items before retrying this email.', 409)
  linkToken(row.id, env)
  const attempt = stamp()
  let query = db.from(table).update({ delivery_state: 'sending', delivery_attempted_at: attempt })
    .eq('id', row.id).eq('user_id', user.id).eq('delivery_state', row.delivery_state)
    .is('sent_at', null).is('signed_at', null).is('revoked_at', null).gt('expires_at', attempt)
  if (row.delivery_attempted_at) query = query.eq('delivery_attempted_at', row.delivery_attempted_at)
  if (!await data(query.select('id').maybeSingle())) fail('This request changed. Refresh before retrying.', 409)

  const outcome = await deliverInvite(send, user, row, row, env)
  const update = { delivery_state: outcome.state, ...(outcome.sentAt ? { sent_at: outcome.sentAt } : {}) }
  const recorded = await data(db.from(table).update(update).eq('id', row.id).eq('delivery_attempted_at', attempt)
    .select(listColumns).maybeSingle())
  if (!recorded) fail('The email result could not be recorded. Check Outlook Sent Items.', 409)
  return { request: summary(recorded), error: outcome.error }
}

// Each mutation compares the revision of the complete signer snapshot. Concurrent
// claims, signatures and voids then re-evaluate against the winning snapshot.
async function updateGroup(db, initial, change) {
  let row = initial
  for (let tries = 0; tries <= MAX_SIGNERS + 2; tries += 1) {
    const patch = change(row)
    if (!patch) return row
    const updated = await data(db.from(table).update({ ...patch, signers_revision: row.signers_revision + 1 })
      .eq('id', row.id).eq('signers_revision', row.signers_revision).is('revoked_at', null)
      .select(signingColumns).maybeSingle())
    if (updated) return updated
    row = await findRequest(db, row.id, row.user_id)
    if (!row) fail('Signature request unavailable.', 404)
  }
  fail('This request changed. Refresh its status and try again.', 409)
}

async function sendGroup(db, user, row, { env, send, verified, signerId }) {
  if (signerId && !row.signers.some(signer => signer.id === signerId)) fail('Signer unavailable.', 404)
  linkToken(row.id, env)
  const attempt = randomUUID()
  const attemptedAt = stamp()
  const claimed = await updateGroup(db, row, current => {
    if (current.revoked_at || expired(current)) fail('This signature request is no longer active.', 409)
    const eligible = current.signers.filter(signer => (!signerId || signer.id === signerId) && !signer.sent_at && !signer.signed_at &&
      (['pending', 'failed'].includes(deliveryState(signer)) || (signerId && verified && deliveryState(signer) === 'unconfirmed')))
    if (!eligible.length) {
      const signer = current.signers.find(item => item.id === signerId)
      if (signer && !signer.signed_at && !signer.sent_at) {
        fail(deliveryState(signer) === 'unconfirmed' ? 'Check Outlook Sent Items before retrying this email.' :
          'This email is already being sent. Refresh its status before retrying.', 409)
      }
      return null
    }
    const ids = new Set(eligible.map(signer => signer.id))
    return { signers: current.signers.map(signer => ids.has(signer.id)
      ? { ...signer, delivery_state: 'sending', delivery_attempted_at: attemptedAt, delivery_attempt: attempt } : signer) }
  })
  const deliveries = await Promise.all(claimed.signers.filter(signer => signer.delivery_attempt === attempt).map(async signer =>
    [signer.id, await deliverInvite(send, user, claimed, signer, env)]))
  if (!deliveries.length) return { request: summary(claimed) }

  const outcomes = new Map(deliveries)
  const result = await updateGroup(db, claimed, current => {
    if (current.revoked_at || !current.signers.some(signer => signer.delivery_attempt === attempt)) return null
    return { signers: current.signers.map(signer => {
      if (signer.delivery_attempt !== attempt) return signer
      const outcome = outcomes.get(signer.id)
      return { ...signer, delivery_state: outcome.state, delivery_attempt: null,
        ...(outcome.sentAt ? { sent_at: outcome.sentAt } : {}) }
    }) }
  })
  const errors = deliveries.filter(([, outcome]) => outcome.error).map(([id, outcome]) =>
    claimed.signers.find(signer => signer.id === id).recipient_name + ': ' + outcome.error)
  return { request: summary(result), ...(errors.length ? { error: errors.join(' ') } : {}) }
}

async function voidGroup(db, row) {
  await updateGroup(db, row, current => {
    if (current.revoked_at || current.signed_at || allSigned(current) ||
        current.signers.some(signer => deliveryState(signer) === 'sending')) {
      fail('The request is signed, already voided, or has a send in progress.', 409)
    }
    return { revoked_at: stamp() }
  })
}

async function downloadLink(db, row, path, label) {
  const download = row.document_name.replace(/[/:*?"<>|\\]/g, '_').replace(/\.pdf$/i, '') + ' - ' + label + '.pdf'
  const link = await data(db.storage.from(SIGNATURE_BUCKET).createSignedUrl(path, 300, { download }))
  return link.signedUrl
}

async function downloadSigned(db, row) {
  if (!row.signed_file) fail('This document has not been signed.', 409)
  return { status: 'signed', signed_at: row.signed_at,
    download_url: await downloadLink(db, row, row.signed_file, 'signed') }
}

function signatureSets(row, signers) {
  return signers.map(signer => ({ fields: assignedFields(row, signer),
    values: signerValues(signer, signer.evidence), evidence: signer.evidence }))
}

async function downloadStaffCopy(db, row, notify) {
  if (!row.signers || row.signed_file) return downloadSigned(db, row)
  if (row.revoked_at) fail('This signature request was voided.', 409)
  if (allSigned(row)) return completeGroup(db, row, notify)

  const signed = row.signers.filter(signer => signer.signed_at)
  if (!signed.length) fail('This document has not been signed.', 409)
  const original = await unsignedBytes(db, row)
  const bytes = await signDocumentPdfForSigners(original, signatureSets(row, signed), { includeAudit: false })
  const snapshot = digest(JSON.stringify(signed.map(({ id, signed_at }) => [id, signed_at])))
  const path = row.user_id + '/' + row.id + '/partial-' + snapshot + '.pdf'
  await data(db.storage.from(SIGNATURE_BUCKET).upload(path, bytes, { contentType: 'application/pdf', upsert: true }))
  return { status: 'partially_signed', download_url: await downloadLink(db, row, path, 'partially signed') }
}

async function signedCompletion(db, row, signed, evidence, notify) {
  const path = row.user_id + '/' + row.id + '/signed-' + randomUUID() + '.pdf'
  const storage = db.storage.from(SIGNATURE_BUCKET)
  await data(storage.upload(path, signed, { contentType: 'application/pdf' }))
  let query = db.from(table).update({ signed_at: evidence.signed_at, signed_file: path,
    signed_sha256: digest(signed), evidence }).eq('id', row.id).is('signed_at', null).is('revoked_at', null)
  if (!row.signers) query = query.gt('expires_at', stamp())
  const committed = await data(query.select(signingColumns).maybeSingle())
  if (!committed) {
    await storage.remove([path])
    const latest = await findRequest(db, row.id)
    if (latest?.signed_at) return downloadSigned(db, latest)
    fail(unavailable, 409)
  }
  try { await notify(db, committed, { document: true }) }
  catch (error) { console.warn('Could not record document completion email', error.code || error.name || 'error') }
  return downloadSigned(db, committed)
}

async function completeGroup(db, row, notify) {
  if (row.signed_file) return downloadSigned(db, row)
  if (!allSigned(row)) fail('The document is waiting for other signatures.', 409)
  const bytes = await unsignedBytes(db, row)
  const sets = signatureSets(row, row.signers)
  const signed = await signDocumentPdfForSigners(bytes, sets)
  const signedAt = row.signers.map(signer => signer.signed_at).sort().at(-1)
  return signedCompletion(db, row, signed, { signed_at: signedAt, signers: sets.map(set => set.evidence) }, notify)
}

async function signGroup(db, row, signer, evidence, bytes, notify) {
  try {
    await validateDocumentSignaturePdf(bytes, assignedFields(row, signer), signerValues(signer, evidence))
  } catch (error) {
    if (error.message?.startsWith('The signature field')) fail('The signature box is too small. Contact the firm to adjust it.', 422)
    fail('Mio could not sign this PDF. Contact the firm for help.', 422)
  }
  const saved = await updateGroup(db, row, current => {
    if (current.revoked_at || expired(current)) fail(unavailable, 409)
    const present = current.signers.find(item => item.id === signer.id)
    if (present.signed_at) return null
    return { signers: current.signers.map(item => item.id === signer.id
      ? { ...item, signed_at: evidence.signed_at, evidence } : item) }
  })
  return allSigned(saved) ? completeGroup(db, saved, notify) : { status: 'signature_received', document_name: row.document_name }
}

async function publicAction(db, req, body, env, notify) {
  const { action, id, token, signer_id: signerId } = body
  if (!uuid(id) || (signerId !== undefined && !uuid(signerId)) || !sha256(token) ||
    !timingSafeEqual(Buffer.from(token, 'hex'), Buffer.from(linkToken(id, env, signerId), 'hex'))) fail(unavailable, 404)
  const row = await findRequest(db, id)
  const signer = row?.signers ? row.signers.find(item => item.id === signerId) : !signerId && row
  if (!signer || row.revoked_at || !signer.delivery_attempted_at ||
    (!signer.signed_at && ['failed', 'pending'].includes(signer.delivery_state))) fail(unavailable, 404)
  if (expired(row)) fail('This signing link expired. Contact the firm for help.', 410)
  if (row.signed_at) return downloadSigned(db, row)
  if (row.signers && signer.signed_at) {
    return allSigned(row) ? completeGroup(db, row, notify) : { status: 'signature_received', document_name: row.document_name }
  }
  const started = new Date()
  const date = signingDate(started)
  if (action === 'load') {
    const preview = await data(db.storage.from(SIGNATURE_BUCKET).createSignedUrl(sourcePath(row.user_id, id), 1800))
    return { status: 'awaiting_signature', document_url: preview.signedUrl, document_name: row.document_name,
      name: signer.recipient_name, email: signer.recipient_email, date,
      fields: row.signers ? assignedFields(row, signer) : row.fields,
      original_sha256: row.original_sha256, consent: DOCUMENT_CONSENT }
  }
  if (body.consent !== true || !validSignatureDrawing(body.drawing)) {
    fail('Draw your signature and confirm that you intend to sign. Refresh the page if you do not see a signature pad.', 400)
  }
  if (body.original_sha256 !== row.original_sha256 || body.date !== date) fail('Refresh the page and review the document again before signing.', 409)

  const bytes = await unsignedBytes(db, row)
  const ip = String(req.headers?.['x-vercel-proxied-for'] || '').split(',')[0].trim()
  const evidence = { id, ...(signerId ? { signer_id: signerId } : {}), recipient_email: signer.recipient_email,
    drawing: body.drawing, signed_at: started.toISOString(), consent: DOCUMENT_CONSENT, original_sha256: row.original_sha256,
    access_method: 'private_email_link', ip: isIP(ip) ? ip : null, user_agent: String(req.headers?.['user-agent'] || '').slice(0, 512) }
  if (row.signers) return signGroup(db, row, signer, evidence, bytes, notify)
  let signed
  try {
    signed = await signDocumentPdf(bytes, row.fields, signerValues(signer, evidence), evidence)
  } catch (error) {
    if (error.message?.startsWith('The signature field')) fail('The signature box is too small. Contact the firm to adjust it.', 422)
    fail('Mio could not sign this PDF. Contact the firm for help.', 422)
  }
  return signedCompletion(db, row, signed, evidence, notify)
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
        let query = db.from(table).select(summaryColumns).eq('user_id', user.id)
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
      if (action === 'send' || action === 'retry') {
        const send = providedSend || createPortalMailer({ db, env }).staffMailSender({ staffId: user.id, ownerEmail: user.email })
        const verified = action === 'retry' && body.verified === true
        if (row.signers) {
          const signerId = body.signer_id
          if (action === 'retry' && !uuid(signerId)) fail('Select the signer to retry.', 400)
          return res.status(200).json(await sendGroup(db, user, row, { env, send, verified, signerId }))
        }
        return res.status(200).json(await sendRequest(db, user, row, { env, send, verified }))
      }
      if (action === 'download') {
        return res.status(200).json(await downloadStaffCopy(db, row, notify))
      }
      if (action === 'retry_notification') {
        const state = await notify(db, row, { document: true, retryUnconfirmed: body.verified === true })
        return res.status(200).json({ notification_state: state })
      }
      if (action === 'void') {
        if (row.signers) {
          await voidGroup(db, row)
          return res.status(200).json({ ok: true })
        }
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
