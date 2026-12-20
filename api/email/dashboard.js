// Email dashboard API — one serverless function for the whole feature.
//
// Actions are dispatched by ?action= so the feature adds a single Vercel
// function instead of many (the project already sits near Vercel's per-plan
// function ceiling). The Microsoft OAuth redirect reuses the existing
// /api/microsoft/callback flow (no new Azure redirect URI is required).
//
//   status           GET    list connected mailboxes + scopes
//   connect_start    POST   build a Microsoft OAuth URL for a mailbox
//   disconnect       POST   remove a connected mailbox
//   folders          GET    list mail folders for the connected mailboxes
//   messages         GET    list messages for the selected folders
//   message          GET    one message (with body)
//   classify         POST   AI classification (real OpenAI + Graph context)
//   draft            POST   AI draft suggestion
//   settings         GET/POST folder selection
//   resolve          POST   set per-category resolution
//   resolutions      GET    read resolution state

import { nativeResponseSentAt, matchSentResponses, recentSentResponses } from '../../lib/email/responseStatus.js'
import { draftFromInstructions } from '../../lib/email/newDraft.js'
import { createReplyService } from '../../lib/email/replyService.js'
import { replyRepository } from '../../lib/email/replyRepository.js'
import { requireParalegalUser } from '../../lib/paralegal/auth.js'
import { buildAuthorizationUrl } from '../../lib/paralegal/microsoft/oauth.js'
import { signOAuthState } from '../../lib/paralegal/microsoft/state.js'
import { createEmailTokenStore } from '../../lib/email/tokenStore.js'
import { usableEmailToken } from '../../lib/email/connection.js'
import { moveMessageToRead } from '../../lib/email/readFolder.js'
import * as graphMail from '../../lib/email/graphMail.js'
import { browseFolderPage, browseFolders } from '../../lib/email/browse.js'
import { reviewReadCandidates } from '../../lib/email/readSuggestions.js'
import { classifyEmail, draftReply, openAiText, aiConfigured } from '../../lib/email/classify.js'
import { EMAIL_CATEGORIES, normalizeCategories } from '../../lib/email/categories.js'
import { toIndex } from '../../lib/email/resolution.js'
import { normalizeFolderSettings } from '../../lib/email/folders.js'
import { createClient } from '@supabase/supabase-js'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { PUBLIC_SUPABASE_URL } from '../../src/mioSupabasePublic.js'

const PRIMARY_MAILBOX = 'ben@beveridgelawfirm.com'
export const DEFAULT_MAILBOXES = ['ben@beveridgelawfirm.com', 'service@beveridgelawfirm.com', 'office@beveridgelawfirm.com', 'billing@beveridgelawfirm.com']

// Read/write is required for explicit moves to Read in own/shared mailboxes.
// Sending is explicit in the reply composer. Calendar and files remain read-only.
const EMAIL_GRAPH_SCOPES = [
  'openid', 'profile', 'email', 'offline_access',
  'Mail.ReadWrite', 'Mail.ReadWrite.Shared', 'Mail.Send', 'Mail.Send.Shared',
  'Calendars.Read', 'Files.Read.All',
]

// Reuse the existing Microsoft OAuth redirect (the same one the service inbox /
// paralegal connection uses), so no new redirect URI must be registered in Azure.
function redirectUri(env = process.env) {
  return String(env.MICROSOFT_REDIRECT_URI || '').trim()
}

function clientConfig(env = process.env) {
  return {
    clientId: env.MICROSOFT_CLIENT_ID || '',
    tenant: env.MICROSOFT_TENANT || 'common',
  }
}

function serverSupabase(env = process.env) {
  const url = env.SUPABASE_URL || env.VITE_SUPABASE_URL || PUBLIC_SUPABASE_URL || ''
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || ''
  if (!url || !serviceKey) return null
  return createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
}

function normalizeMessage(raw, accountEmail, folderId, includeBody = true, folderName = '') {
  return {
    responseSentAt: nativeResponseSentAt(raw),
    internetMessageId: raw.internetMessageId || '',
    id: String(raw.id || ''),
    subject: String(raw.subject || ''),
    fromName: String(raw.from?.emailAddress?.name || ''),
    from: raw.from?.emailAddress?.address || raw.from?.address || '',
    to: (raw.toRecipients || []).map((r) => r.emailAddress?.address).filter(Boolean),
    cc: (raw.ccRecipients || []).map((r) => r.emailAddress?.address).filter(Boolean),
    receivedDateTime: String(raw.receivedDateTime || ''),
    hasAttachments: Boolean(raw.hasAttachments),
    isRead: Boolean(raw.isRead),
    folderId: String(raw.parentFolderId || folderId || ''),
    folderName: folderName || ({ inbox: 'Inbox', sentitems: 'Sent Items', drafts: 'Drafts', deleteditems: 'Deleted Items', junkemail: 'Junk Email' }[String(folderId || '').toLowerCase()] || ''),
    matchingText: String(raw.body?.content || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').slice(0, 20000),
    accountEmail: String(accountEmail || '').trim().toLowerCase(),
    bodyPreview: String(raw.bodyPreview || ''),
    body: includeBody ? String(raw.body?.content || '') : '',
    bodyType: String(raw.body?.contentType || ''),
    conversationId: String(raw.conversationId || ''),
    isDraft: Boolean(raw.isDraft),
    webLink: String(raw.webLink || ''),
  }
}

async function tokenForMailbox(store, userId, mailbox) {
  const own = await usableEmailToken(store, userId, mailbox)
  if (own) return { token: own, base: `/users/${mailbox}` }
  if (mailbox !== PRIMARY_MAILBOX) {
    const primary = await usableEmailToken(store, userId, PRIMARY_MAILBOX)
    if (primary) return { token: primary, base: `/users/${mailbox}` }
  }
  return null
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  const action = String((req.query && req.query.action) || 'status')
  try {
    const user = await requireParalegalUser(req)
    if (action === 'connect_start') return await connectStart(req, res, user)
    if (action === 'response_status') return await responseStatus(req, res, user)
    if (action === 'compose_instructions') {
      if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' })
      return res.status(200).json(await draftFromInstructions({ instructions: String(req.body?.instructions || ''), contacts: Array.isArray(req.body?.contacts) ? req.body.contacts : [], generate: openAiText }))
    }
    if (action.startsWith('reply_')) return await replyAction(req, res, user, action)
    switch (action) {
      case 'status': return status(req, res, user)
      case 'disconnect': return disconnect(req, res, user)
      case 'browse_folders': return await folderBrowser(req, res, user, false)
      case 'browse_messages': return await folderBrowser(req, res, user, true)
      case 'review_read': return await reviewRead(req, res, user)
      case 'folders': return folders(req, res, user)
      case 'messages': return messages(req, res, user)
      case 'message': return message(req, res, user)
      case 'attachment': return attachment(req, res, user)
      case 'thread': return thread(req, res, user)
      case 'move_to_read': return await moveToRead(req, res, user)
      case 'classify': return classify(req, res, user)
      case 'draft': return draft(req, res, user)
      case 'settings': return settings(req, res, user)
      case 'resolve': return resolve(req, res, user)
      case 'resolutions': return resolutions(req, res, user)
      default: return res.status(400).json({ ok: false, error: 'Unknown action.' })
    }
  } catch (error) {
    return res.status(error.statusCode || 500).json({ ok: false, error: error.message || 'Email dashboard request failed.', code: error.code, accountEmail: error.accountEmail, folders: error.folders })
  }
}

function missingScopes(scopes = []) {
  const have = new Set((scopes || []).map((s) => s.toLowerCase()))
  const required = ['Mail.ReadWrite', 'Mail.ReadWrite.Shared', 'Mail.Send', 'Mail.Send.Shared', 'Calendars.Read', 'Files.Read.All']
  return required.filter((s) => !have.has(s.toLowerCase()) && !(s === 'Mail.Read' && have.has('mail.readwrite')))
}

async function status(_req, res, user) {
  const store = createEmailTokenStore()
  const tokens = await store.listForUser(user.id)
  const accounts = tokens.map((t) => ({
    accountEmail: t.accountEmail,
    displayName: t.displayName || '',
    connected: true,
    scopes: t.scopes,
    missingScopes: missingScopes(t.scopes),
  }))
  const connectedEmails = new Set(accounts.map((a) => a.accountEmail))
  const available = DEFAULT_MAILBOXES.map((mailbox) => ({ accountEmail: mailbox, connected: connectedEmails.has(mailbox) }))
  return res.status(200).json({ ok: true, accounts, available, categories: EMAIL_CATEGORIES })
}

async function connectStart(req, res, user) {
  const account = String((req.body && req.body.account) || PRIMARY_MAILBOX).trim().toLowerCase()
  if (!account.endsWith('@beveridgelawfirm.com')) return res.status(400).json({ ok: false, error: 'Only @beveridgelawfirm.com mailboxes can be connected.' })
  const { clientId, tenant } = clientConfig()
  const redirectUriValue = redirectUri()
  if (!clientId || !redirectUriValue) return res.status(503).json({ ok: false, error: 'Microsoft OAuth is not configured on the server.' })
  const state = signOAuthState({ userId: user.id, accountEmail: account })
  const url = buildAuthorizationUrl({
    clientId,
    redirectUri: redirectUriValue,
    tenant,
    scopes: EMAIL_GRAPH_SCOPES,
    state,
    loginHint: account,
  })
  return res.status(200).json({ ok: true, url })
}

async function disconnect(req, res, user) {
  const account = String((req.body && req.body.account) || '').trim().toLowerCase()
  if (!account) return res.status(400).json({ ok: false, error: 'A mailbox is required.' })
  await createEmailTokenStore().remove(user.id, account)
  return res.status(200).json({ ok: true })
}

async function folders(req, res, user) {
  const store = createEmailTokenStore()
  const result = []
  for (const accountEmail of DEFAULT_MAILBOXES) {
    const connection = await tokenForMailbox(store, user.id, accountEmail)
    if (!connection) continue
    try {
      const { data } = await graphMail.listMailFolders({ accessToken: connection.token.accessToken, accountEmail: connection.base === '/me' ? '' : accountEmail })
      const folders = (data.value || []).map((f) => ({ id: f.id, name: f.displayName, childFolderCount: f.childFolderCount || 0, accountEmail }))
      result.push({ accountEmail, folders })
    } catch { /* skip a mailbox that cannot be read yet */ }
  }
  return res.status(200).json({ ok: true, folders: result })
}

async function messages(req, res, user) {
  const store = createEmailTokenStore()
  const db = serverSupabase()
  const settingsRows = db ? (await readSettings(db, user.id)).rows : []
  const settings = toSettingsMap(settingsRows)
  const out = []
  const seen = new Set()
  const warnings = []
  for (const accountEmail of DEFAULT_MAILBOXES) {
    let connection
    try { connection = await tokenForMailbox(store, user.id, accountEmail) }
    catch (err) { warnings.push({ accountEmail, error: err.message }); continue }
    if (!connection) continue
    const chosen = Object.hasOwn(settings,accountEmail) ? settings[accountEmail] : ['inbox']
    for (const folderId of chosen) {
      let page
      try {
        page = await graphMail.listFolderMessages({ accessToken: connection.token.accessToken, accountEmail: connection.base === '/me' ? '' : accountEmail, folderId })
      } catch (err) {
        warnings.push({ accountEmail, error: [401, 403].includes(Number(err.statusCode)) ? 'Outlook access is unavailable. Connect or reconnect this mailbox in Mailbox settings.' : 'Could not load the selected Outlook folder. Check Mailbox settings and refresh.' })
        continue
      }
      let folderName = settingsRows.find(row => row.account_email === accountEmail && row.folder_id === folderId)?.folder_name || (folderId.toLowerCase() === 'inbox' ? 'Inbox' : '')
      if (!folderName) { try { folderName = (await graphMail.getMailFolder({ accessToken: connection.token.accessToken, accountEmail, folderId })).data.displayName || '' } catch {} }
      for (const raw of page.data.value || []) {
        const msg = normalizeMessage(raw, accountEmail, folderId, false, folderName)
        const key=`${accountEmail}::${msg.id}`
        if (!msg.id || seen.has(key)) continue
        seen.add(key)
        out.push(msg)
      }
    }
  }
  out.sort((a, b) => (b.receivedDateTime || '').localeCompare(a.receivedDateTime || ''))
  return res.status(200).json({ ok: true, messages: out, warnings })
}

async function message(req, res, user) {
  const id = String((req.query && req.query.id) || '')
  const accountEmail = String((req.query && req.query.accountEmail) || '').trim().toLowerCase()
  if (!id || !DEFAULT_MAILBOXES.includes(accountEmail)) return res.status(400).json({ ok: false, error: 'A source mailbox and message id are required.' })
  const store = createEmailTokenStore()
  const connection = accountEmail ? await tokenForMailbox(store, user.id, accountEmail) : null
  const token = connection?.token
  if (!token) return res.status(409).json({ ok: false, error: 'Connect the source mailbox first.' })
  const { data } = await graphMail.getMessage({ accessToken: token.accessToken, accountEmail: connection?.base === '/me' ? '' : accountEmail, messageId: id })
  let attachments = []
  let attachmentError = ''
  if (data.hasAttachments) {
    try {
      const result = await graphMail.listMessageAttachments({ accessToken: token.accessToken, accountEmail, messageId: id })
      attachments = (result.data.value || []).map(item => ({ id: item.id, name: item.name || 'Attachment', size: item.size || 0, contentType: item.contentType || '', isInline: Boolean(item.isInline) }))
    } catch (error) { attachmentError = error.message || 'Could not list attachments.' }
  }
  return res.status(200).json({ ok: true, message: { ...normalizeMessage(data, accountEmail, data.parentFolderId || ''), attachments, attachmentError } })
}

async function attachment(req, res, user) {
  const id = String(req.query?.id || ''), attachmentId = String(req.query?.attachmentId || '')
  const accountEmail = String(req.query?.accountEmail || '').trim().toLowerCase()
  if (!id || !attachmentId || !DEFAULT_MAILBOXES.includes(accountEmail)) return res.status(400).json({ ok: false, error: 'A source mailbox, message and attachment are required.' })
  const connection = await tokenForMailbox(createEmailTokenStore(), user.id, accountEmail)
  if (!connection?.token) return res.status(409).json({ ok: false, error: 'Connect the source mailbox first.' })
  const { data } = await graphMail.getMessageAttachment({ accessToken: connection.token.accessToken, accountEmail, messageId: id, attachmentId })
  if (!['#microsoft.graph.fileAttachment', '#microsoft.graph.itemAttachment'].includes(data['@odata.type'])) return res.status(422).json({ ok: false, error: 'This attachment type cannot be downloaded here.' })
  const stream = await graphMail.streamMessageAttachment({ accessToken: connection.token.accessToken, accountEmail, messageId: id, attachmentId })
  const filename = String(data.name || 'attachment').replace(/[\r\n\\/]/g, '_').slice(0, 180)
  res.setHeader('Content-Type', 'application/octet-stream')
  res.setHeader('Content-Disposition', `attachment; filename="${filename.replace(/[";]/g, '_')}"`)
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.status(200)
  await pipeline(Readable.fromWeb(stream), res)
}

async function thread(req,res,user){
 const accountEmail=String(req.query?.accountEmail||'').trim().toLowerCase(),conversationId=String(req.query?.conversationId||'')
 if(!DEFAULT_MAILBOXES.includes(accountEmail)||!conversationId)return res.status(400).json({error:'A connected mailbox and conversation id are required.'})
 const connection=await tokenForMailbox(createEmailTokenStore(),user.id,accountEmail)
 if(!connection)return res.status(409).json({error:'Connect this mailbox first.'})
 const {data}=await graphMail.listConversation({accessToken:connection.token.accessToken,accountEmail:connection.base==='/me'?'':accountEmail,conversationId})
 const messages=(data.value||[]).map(m=>normalizeMessage(m,accountEmail,m.parentFolderId)).sort((a,b)=>a.receivedDateTime.localeCompare(b.receivedDateTime))
 return res.status(200).json({ok:true,messages,truncated:Boolean(data['@odata.nextLink'])})
}

async function buildContext(user, message, matterName) {
  const store = createEmailTokenStore()
  const accountEmail = message.accountEmail || PRIMARY_MAILBOX
  const connection = await tokenForMailbox(store, user.id, accountEmail)
  if (!connection) return {}
  const base = connection.base === '/me' ? '' : accountEmail
  const context = {}
  try {
    const start = new Date(Date.now() - 86400000).toISOString()
    const end = new Date(Date.now() + 14 * 86400000).toISOString()
    const cal = await graphMail.getCalendarView({ accessToken: connection.token.accessToken, accountEmail: base, startDateTime: start, endDateTime: end })
    context.calendar = (cal.data.value || []).map((e) => ({ subject: e.subject, start: e.start?.dateTime, end: e.end?.dateTime }))
  } catch { /* calendar context is best-effort */ }
  try {
    const q = matterName || message.subject || ''
    if (q) {
      const drive = await graphMail.searchOneDrive({ accessToken: connection.token.accessToken, accountEmail: base, query: q })
      context.onedrive = (drive.data.value || []).map((i) => ({ name: i.name, webUrl: i.webUrl }))
    }
  } catch { /* OneDrive context is best-effort */ }
  return context
}

async function classify(req, res, user) {
  const message = (req.body && req.body.message) || {}
  if (!message.id && !message.subject) return res.status(400).json({ ok: false, error: 'A message is required.' })
  const context = await buildContext(user, message, (req.body && req.body.matterName) || '')
  const result = await classifyEmail({ message, context })
  return res.status(200).json({ ok: true, ...result })
}

async function draft(req, res, user) {
  const message = (req.body && req.body.message) || {}
  if (!message.id && !message.subject) return res.status(400).json({ ok: false, error: 'A message is required.' })
  const matterName = (req.body && req.body.matterName) || ''
  const context = await buildContext(user, message, matterName)
  const result = await draftReply({ message, context: { ...context, matterName } })
  return res.status(200).json({ ok: true, ...result })
}

function toSettingsMap(rows = []) {
  return normalizeFolderSettings(rows)
}

async function readSettings(db, userId) {
  const { data, error } = await db.from('mio_email_folder_settings').select('account_email, folder_id, folder_name, enabled').eq('user_id', userId)
  return { rows: data || [], error }
}

async function settings(req, res, user) {
  const db = serverSupabase()
  if (!db) return res.status(503).json({ ok: false, error: 'Supabase is not configured on the server.' })
  if (req.method === 'GET') {
    const { rows, error } = await readSettings(db, user.id)
    if (error) throw Object.assign(new Error('Could not load folder settings.'), { statusCode: 500 })
    return res.status(200).json({ ok: true, settings: toSettingsMap(rows) })
  }
  if (req.method === 'POST') {
    const accountEmail = String((req.body && req.body.accountEmail) || '').trim().toLowerCase()
    const selections = Array.isArray((req.body && req.body.selections)) ? req.body.selections : []
    if (!accountEmail) return res.status(400).json({ ok: false, error: 'A mailbox is required.' })
    const rows = selections.map((s) => ({
      user_id: user.id,
      account_email: accountEmail,
      folder_id: String(s.folderId || s.folder_id || ''),
      folder_name: String(s.folderName || s.folder_name || ''),
      enabled: s.enabled !== false,
      updated_at: new Date().toISOString(),
    }))
    if(!rows.length)rows.push({user_id:user.id,account_email:accountEmail,folder_id:'inbox',folder_name:'Inbox',enabled:false,updated_at:new Date().toISOString()})
    const { error: delErr } = await db.from('mio_email_folder_settings').delete().eq('user_id', user.id).eq('account_email', accountEmail)
    if (delErr) throw Object.assign(new Error('Could not clear folder settings.'), { statusCode: 500 })
    if (rows.length) {
      const { error } = await db.from('mio_email_folder_settings').upsert(rows)
      if (error) throw Object.assign(new Error('Could not save folder settings.'), { statusCode: 500 })
    }
    return res.status(200).json({ ok: true, settings: toSettingsMap(rows) })
  }
  return res.status(405).json({ ok: false, error: 'Method not allowed.' })
}

async function resolve(req, res, user) {
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed.' })
  const db = serverSupabase()
  if (!db) return res.status(503).json({ ok: false, error: 'Supabase is not configured on the server.' })
  const messageId = String((req.body && req.body.messageId) || '')
  const category = normalizeCategories([req.body && req.body.category])[0]
  const resolved = Boolean(req.body && req.body.resolved)
  if (!messageId || !category) return res.status(400).json({ ok: false, error: 'messageId and category are required.' })
  if (resolved) {
    const { error } = await db.from('mio_email_resolutions').upsert({
      user_id: user.id, message_id: messageId, category,
      resolved: true, resolved_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    })
    if (error) throw Object.assign(new Error('Could not save resolution.'), { statusCode: 500 })
  } else {
    const { error } = await db.from('mio_email_resolutions').delete().eq('user_id', user.id).eq('message_id', messageId).eq('category', category)
    if (error) throw Object.assign(new Error('Could not clear resolution.'), { statusCode: 500 })
  }
  return res.status(200).json({ ok: true })
}

async function resolutions(req, res, user) {
  const db = serverSupabase()
  if (!db) return res.status(503).json({ ok: false, error: 'Supabase is not configured on the server.' })
  const { data, error } = await db.from('mio_email_resolutions').select('message_id, category, resolved, resolved_at').eq('user_id', user.id)
  if (error) throw Object.assign(new Error('Could not load resolutions.'), { statusCode: 500 })
  return res.status(200).json({ ok: true, resolutions: toIndex(data || []) })
}

async function moveToRead(req, res, user) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' })
  const accountEmail = String(req.body?.accountEmail || '').trim().toLowerCase()
  const id = String(req.body?.id || '')
  if (!DEFAULT_MAILBOXES.includes(accountEmail) || !id || id.length > 2048) return res.status(400).json({ error: 'A valid source mailbox and message are required.' })
  const connection = await tokenForMailbox(createEmailTokenStore(), user.id, accountEmail)
  if (!connection) return res.status(409).json({ error: `Connect ${accountEmail} first.` })
  const scopes = new Set((connection.token.scopes || []).map(s => s.toLowerCase()))
  if (!scopes.has('mail.readwrite') && !scopes.has('mail.readwrite.shared')) return res.status(409).json({ error: 'Moving email needs Outlook write permission. Reconnect in Mailbox settings, then try again.' })
  try {
    const preferredFolderId = String(req.body?.destinationId || '')
    if (preferredFolderId.length > 2048) return res.status(400).json({ error: 'Invalid Read folder.' })
    const result = await moveMessageToRead({ accessToken: connection.token.accessToken, accountEmail, messageId: id, preferredFolderId })
    return res.status(200).json({ ok: true, id, accountEmail, destination: result.destination })
  } catch (err) {
    if ([401,403].includes(Number(err.statusCode))) return res.status(409).json({ error: `Reconnect ${accountEmail} with mail write access in Mailbox settings. Shared mailboxes also require Microsoft 365 permission.` })
    throw err
  }
}

async function folderBrowser(req, res, user, includeMessages) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed.' })
  const accountEmail = String(req.query?.accountEmail || '').trim().toLowerCase()
  const folderId = String(req.query?.folderId || 'inbox'), parentId = String(req.query?.parentId || ''), nextPage = String(req.query?.nextPage || '')
  if (!DEFAULT_MAILBOXES.includes(accountEmail) || folderId.length > 2048 || parentId.length > 2048 || nextPage.length > 16000) return res.status(400).json({ error: 'A valid mailbox and folder are required.' })
  const connection = await tokenForMailbox(createEmailTokenStore(), user.id, accountEmail)
  if (!connection) return res.status(409).json({ error: `Connect ${accountEmail} in Mailbox settings first.` })
  const options = { accessToken: connection.token.accessToken, accountEmail }
  if (includeMessages) {
    const folderMeta = await graphMail.getMailFolder({ ...options, folderId })
    const page = await browseFolderPage({ ...options, folderId, nextPage, folderAliases: [folderMeta.data.id].filter(Boolean) })
    return res.status(200).json({ ok: true, messages: page.items.map(raw => normalizeMessage(raw, accountEmail, folderId, false, folderMeta.data.displayName)), nextPage: page.nextPage, folder: { id: folderMeta.data.id, name: folderMeta.data.displayName, totalItemCount: folderMeta.data.totalItemCount, childFolderCount: folderMeta.data.childFolderCount } })
  }
  const items = await browseFolders({ ...options, parentId })
  return res.status(200).json({ ok: true, folders: items.map(f => ({ id: f.id, name: f.displayName, childFolderCount: f.childFolderCount || 0, totalItemCount: f.totalItemCount || 0 })) })
}
async function reviewRead(req, res, _user) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' })
  const messages = req.body?.messages
  if (!Array.isArray(messages) || !messages.length || messages.length > 20 || messages.some(m => !m || !m.id || !DEFAULT_MAILBOXES.includes(m.accountEmail))) return res.status(400).json({ error: 'Review between 1 and 20 emails from connected firm mailboxes.' })
  const result = await reviewReadCandidates(messages, { generate: aiConfigured() ? openAiText : undefined })
  return res.status(200).json({ ok: true, ...result, ...(!aiConfigured() ? { warning: 'AI review is not configured. Showing rule-based suggestions.' } : {}) })
}

const replyMethods = { reply_prepare: 'prepare', reply_status: 'status', reply_save: 'save', reply_send: 'send', reply_discard: 'discard', reply_attachment: 'addAttachment', reply_upload_start: 'beginUpload', reply_upload_chunk: 'uploadChunk', reply_upload_cancel: 'cancelUpload', reply_attachment_delete: 'removeAttachment' }
async function replyAction(req, res, user, action) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST for Outlook replies.' })
  const method = replyMethods[action]
  if (!method) return res.status(400).json({ error: 'Unknown reply action.' })
  const db = serverSupabase()
  if (!db) return res.status(503).json({ error: 'Outlook reply storage is unavailable.' })
  const store = createEmailTokenStore()
  const service = createReplyService({ repository: replyRepository(db), accounts: DEFAULT_MAILBOXES, getConnection: (userId, mailbox) => tokenForMailbox(store, userId, mailbox) })
  try { return res.status(200).json(await service[method](req.body || {}, user.id)) }
  catch (err) { return res.status(err.statusCode || 400).json({ error: err.message || 'Outlook reply request failed.', code: err.code }) }
}

async function responseStatus(req, res, user) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' })
  const messages = (Array.isArray(req.body?.messages) ? req.body.messages : []).slice(0,250).filter(message => DEFAULT_MAILBOXES.includes(message.accountEmail) && message.id && message.internetMessageId)
  if (!messages.length) return res.status(200).json({ statuses: {} })
  const since = new Date(Math.min(...messages.map(message => Date.parse(message.receivedDateTime)).filter(Number.isFinite), Date.now())).toISOString()
  const store = createEmailTokenStore()
  const results = await Promise.allSettled(DEFAULT_MAILBOXES.map(async accountEmail => {
    const connection = await tokenForMailbox(store, user.id, accountEmail)
    return connection ? recentSentResponses({ accountEmail, accessToken: connection.token.accessToken, since }) : { messages: [] }
  }))
  return res.status(200).json({ statuses: matchSentResponses(messages, results.flatMap(result => result.status === 'fulfilled' ? result.value.messages : []), DEFAULT_MAILBOXES), incomplete: results.some(result => result.status === 'rejected' || result.value.truncated) })
}
