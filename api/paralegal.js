/* global process */
// Consolidated Paralegal API. One Vercel function dispatches:
//   /api/paralegal                    -> default (Ask Paralegal, read-only)
//   /api/paralegal/calendar-actions   -> ?action=calendar_actions (rewrite)
//   /api/paralegal/email-actions      -> ?action=email_actions (rewrite)
// All original URLs, methods, query strings, and bodies are preserved.
import { answerTexasResearch } from '../lib/paralegal/texasOpinions.js'
import { createHash } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { requireParalegalUser } from '../lib/paralegal/auth.js'
import { askClaudeParalegal, requestParalegalModel } from '../lib/paralegal/claude.js'
import { createNeedToSetController } from '../src/paralegal/need-to-set-controller.mjs'
import { createSupabaseReviews } from '../lib/paralegal/reviews.js'
import { composeScheduleEmail } from '../lib/paralegal/emailCompose.js'
import { createMicrosoftTokenStore } from '../lib/paralegal/microsoft/tokenStore.js'
import { sendMail } from '../lib/paralegal/microsoft/graph.js'
import { refreshAccessToken, normalizeTokenResponse } from '../lib/paralegal/microsoft/oauth.js'
import { deliverFormspreeNotification } from '../lib/formspreeNotifications.js'
import { PUBLIC_SUPABASE_URL, PUBLIC_SUPABASE_KEY } from '../src/mioSupabasePublic.js'

export default async function handler(req, res) {
  const action = String(req.query?.action || '')
  if (action === 'formspree_notification') return formspreeNotification(req, res)
  if (action === 'calendar_actions') return calendarActions(req, res)
  if (action === 'texas_research') return texasResearch(req, res)
  if (action === 'email_actions') return emailActions(req, res)
  return askParalegal(req, res)
}

async function formspreeNotification(req,res){
  res.setHeader('Cache-Control','no-store')
  if(req.method!=='POST')return res.status(405).json({ok:false,error:'Method not allowed.'})
  try{
    const token=String(req.headers?.['x-mio-formspree-token']||'')
    if(!token)return res.status(401).json({ok:false,error:'Unauthorized'})
    const url=process.env.SUPABASE_URL||process.env.VITE_SUPABASE_URL||PUBLIC_SUPABASE_URL
    const key=process.env.SUPABASE_SERVICE_ROLE_KEY||''
    if(!url||!key)return res.status(503).json({ok:false,error:'Formspree notification service is not configured.'})
    const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}})
    const {data:config,error:configError}=await db.from('mio_formspree_config').select('webhook_token_hash').eq('id',true).single()
    if(configError||!config)return res.status(503).json({ok:false,error:'Formspree webhook is not configured.'})
    if(createHash('sha256').update(token).digest('hex')!==config.webhook_token_hash)return res.status(401).json({ok:false,error:'Unauthorized'})
    const leadId=String(req.body?.lead_id||'')
    if(!leadId)return res.status(400).json({ok:false,error:'lead_id is required.'})
    const [{data:lead,error:leadError},{data:settings,error:settingsError}]=await Promise.all([
      db.from('mio_formspree_leads').select('*').eq('id',leadId).single(),
      db.from('mio_formspree_notification_settings').select('*').eq('id',true).maybeSingle()
    ])
    if(leadError||!lead)return res.status(404).json({ok:false,error:'Formspree submission was not found.'})
    if(settingsError)throw settingsError
    const store=createMicrosoftTokenStore({url,serviceKey:key})
    const result=await deliverFormspreeNotification({
      lead,settings:settings||{},loadToken:userId=>store.load(userId),saveToken:(userId,next)=>store.save(userId,next),
      refreshToken:async current=>{
        const raw=await refreshAccessToken({clientId:process.env.MICROSOFT_CLIENT_ID,clientSecret:process.env.MICROSOFT_CLIENT_SECRET,tenant:process.env.MICROSOFT_TENANT||'common',refreshToken:current.refreshToken})
        const next=normalizeTokenResponse(raw,{accountEmail:current.accountEmail});if(!next.refreshToken)next.refreshToken=current.refreshToken;return next
      },
      send:({accessToken,message})=>sendMail({accessToken,message}),
      update:patch=>db.from('mio_formspree_leads').update(patch).eq('id',leadId).then(({error})=>{if(error)throw error})
    })
    return res.status(200).json({ok:true,status:result.status})
  }catch(error){return res.status(error.statusCode||502).json({ok:false,error:error.message||'Formspree notification failed.'})}
}

async function askParalegal(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed.' })
  try {
    await requireParalegalUser(req)
    const body = req.body && typeof req.body === 'object' ? req.body : {}
    const result = await askClaudeParalegal({
      gatewayKey: process.env.AI_GATEWAY_API_KEY || (!process.env.OPENAI_API_KEY ? process.env.VERCEL_OIDC_TOKEN : undefined),
      apiKey: process.env.ANTHROPIC_API_KEY,
      openaiKey: process.env.OPENAI_API_KEY, openaiModel: process.env.OPENAI_PARALEGAL_MODEL,
      model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5',
      message: body.message,
      history: body.history,
      snapshot: body.snapshot,
    })
    return res.status(200).json({ ok: true, ...result, mode: 'read_only' })
  } catch (error) {
    const status = error.statusCode || (error.code === 'INVALID_MESSAGE' || error.code === 'INVALID_SNAPSHOT' ? 400 : error.code === 'CLAUDE_NOT_CONFIGURED' ? 503 : 500)
    return res.status(status).json({ ok: false, error: error.message || 'Paralegal request failed.' })
  }
}

async function texasResearch(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') return res.status(405).json({ok:false,error:'Method not allowed.'})
  try {
    await requireParalegalUser(req)
    const question = typeof req.body?.message === 'string' ? req.body.message.trim() : ''
    const keywords = typeof req.body?.keywords === 'string' ? req.body.keywords.trim() : ''
    if (!question || question.length > 5000 || keywords.length > 320) {
      return res.status(400).json({ok:false,error:'Enter a question of up to 5,000 characters and up to 320 characters of optional search terms.'})
    }
    const matterId = req.body?.matterId || null
    if (matterId !== null && (typeof matterId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(matterId))) {
      return res.status(400).json({ok:false,error:'Select a valid matter.'})
    }
    const userDb = calendarUserDb(req)
    if (matterId) {
      const { data, error } = await userDb.from('matters').select('id').eq('id', matterId).maybeSingle()
      if (error || !data) return res.status(400).json({ok:false,error:'The selected matter is unavailable.'})
    }
    const draft = req.body?.draft === true
    const db = { rpc:(_name, args) => userDb.rpc('mio_search_firm_texas_opinions', args) }
    const result = await answerTexasResearch({
      question, keywords, db, draft,
      modelRequest:options => requestParalegalModel({
        ...options, gatewayKey:process.env.AI_GATEWAY_API_KEY || (!process.env.OPENAI_API_KEY ? process.env.VERCEL_OIDC_TOKEN : undefined),
        apiKey:process.env.ANTHROPIC_API_KEY, openaiKey:process.env.OPENAI_API_KEY,
        openaiModel:process.env.OPENAI_PARALEGAL_MODEL, model:process.env.ANTHROPIC_MODEL || undefined
      })
    })
    const { data: saved, error: saveError } = await userDb.from('mio_research_history')
      .insert({matter_id:matterId, question, keywords, draft, result}).select('id, matter_id').single()
    if (saveError) console.warn('Could not save research history', {code:saveError.code})
    return res.status(200).json({ok:true,...result,historyId:saved?.id || null,matterId:saved?.matter_id || null})
  } catch (error) {
    return res.status(error.statusCode || 500).json({ok:false,error:error.statusCode ? error.message : 'Texas opinion research could not complete the request.'})
  }
}

// Calendar actions for the Paralegal against Mio's own calendar (Supabase
// `calendar_events`), not Microsoft Graph.
function calendarServerConfig(env = process.env) {
  return {
    url: env.SUPABASE_URL || env.VITE_SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || PUBLIC_SUPABASE_URL,
    key: env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY || PUBLIC_SUPABASE_KEY,
  }
}

function calendarUserDb(req) {
  const { url, key } = calendarServerConfig()
  const authorization = String(req.headers?.authorization || '')
  return createClient(url, key, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false, autoRefreshToken: false } })
}

function eventRow(body = {}) {
  const row = {}
  if (body.title !== undefined) row.title = String(body.title).slice(0, 500)
  if (body.start_date !== undefined) row.start_date = body.start_date
  if (body.end_date !== undefined) row.end_date = body.end_date
  if (body.start_time !== undefined) row.start_time = body.start_time
  if (body.end_time !== undefined) row.end_time = body.end_time
  if (body.is_active !== undefined) row.is_active = !!body.is_active
  if (body.matter_id !== undefined) row.matter_id = body.matter_id
  return row
}

async function calendarActions(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  try {
    await requireParalegalUser(req)
    const method = (req.method || 'GET').toUpperCase()
    if (method === 'POST') return createCalendarEvent(req, res)
    if (method === 'PATCH') return updateCalendarEvent(req, res)
    if (method === 'GET') return listCalendarEvents(req, res)
    return res.status(405).json({ ok: false, error: 'Method not allowed.' })
  } catch (error) {
    return res.status(error.statusCode || 500).json({ ok: false, error: error.message || 'Calendar action failed.' })
  }
}

async function createCalendarEvent(req, res) {
  const row = eventRow(req.body || {})
  if (!row.title || !row.start_date) return res.status(400).json({ ok: false, error: 'A title and start_date are required.' })
  const db = calendarUserDb(req)
  const { data, error } = await db.from('calendar_events').insert([row]).select('id').single()
  if (error) return res.status(400).json({ ok: false, error: error.message })
  return res.status(201).json({ ok: true, event: data })
}

async function updateCalendarEvent(req, res) {
  const body = req.body || {}
  const eventId = String(body.eventId || body.id || '')
  if (!eventId) return res.status(400).json({ ok: false, error: 'An eventId is required to update.' })
  const db = calendarUserDb(req)
  const { data, error } = await db.from('calendar_events').update(eventRow(body)).eq('id', eventId).select('id').maybeSingle()
  if (error) return res.status(400).json({ ok: false, error: error.message })
  if (!data) return res.status(404).json({ ok: false, error: 'Event not found.' })
  return res.status(200).json({ ok: true, event: data })
}

async function listCalendarEvents(req, res) {
  const db = calendarUserDb(req)
  const { data, error } = await db.from('calendar_events').select('id, title, start_date, end_date, start_time, end_time, is_active, matter_id').order('start_date', { ascending: true }).range(0, 4999)
  if (error) return res.status(400).json({ ok: false, error: error.message })
  return res.status(200).json({ ok: true, events: data || [] })
}

// Approval-gated email actions: prepare a review card, then send on approval.
function revisionFor(row) {
  return createHash('sha256').update(JSON.stringify([row.currentStep, row.latestUpdate, row.waitingOn, row.nextAction])).digest('hex').slice(0, 32)
}

function mapSnapshotToTasks(snapshot = []) {
  return snapshot.map((row) => ({
    id: String(row.id || ''),
    matterId: String(row.matterId || ''),
    revision: revisionFor(row),
    matterName: String(row.matterName || ''),
    status: String(row.stage || ''),
    step: String(row.currentStep || ''),
    waitingOn: String(row.waitingOn || ''),
    nextAction: String(row.nextAction || ''),
    updatedAt: String(row.latestUpdate || ''),
  }))
}

async function emailActions(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed.' })
  try {
    const user = await requireParalegalUser(req)
    const body = req.body || {}
    if (body.action === 'send_email') return sendEmail(req, res, user, body)
    return prepareEmail(req, res, user, body)
  } catch (error) {
    return res.status(error.statusCode || 500).json({ ok: false, error: error.message || 'Email action failed.' })
  }
}

async function prepareEmail(req, res, user, body) {
  const tasks = mapSnapshotToTasks(body.snapshot || [])
  const contacts = body.contacts || {}
  const controller = createNeedToSetController({
    getSession: async () => ({ ownerId: user.id, ready: true }),
    readTasks: async () => tasks,
    composeEmail: async (_account, task, command) => composeScheduleEmail(task, { action: command.action, instruction: command.instruction, contacts }),
    reviews: createSupabaseReviews(),
  })
  const review = await controller.prepare({ taskId: body.taskId, action: body.emailAction, instruction: body.instruction })
  return res.status(200).json({ ok: true, review })
}

async function sendEmail(req, res, user, body) {
  const reviewId = String(body.reviewId || '')
  if (!reviewId) return res.status(400).json({ ok: false, error: 'A reviewId is required to send.' })
  const reviews = createSupabaseReviews()
  const review = await reviews.load(user.id, reviewId)
  if (!review) return res.status(404).json({ ok: false, error: 'Review not found.' })
  if (Date.parse(review.expiresAt) <= Date.now()) return res.status(409).json({ ok: false, error: 'Review expired; prepare a fresh draft.' })
  const token = await createMicrosoftTokenStore().load(user.id)
  if (!token) return res.status(409).json({ ok: false, error: 'Connect Outlook before sending.' })
  const { status } = await sendMail({
    accessToken: token.accessToken,
    message: {
      subject: review.email.subject,
      body: { contentType: 'Text', content: review.email.body },
      toRecipients: review.email.to.map((address) => ({ emailAddress: { address } })),
    },
  })
  return res.status(200).json({ ok: true, status, note: 'Accepted for sending; delivery is confirmed by the provider separately.' })
}
