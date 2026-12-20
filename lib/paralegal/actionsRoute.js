// Paralegal action route (tool dispatch). Moved out of api/ so it can be served
// by the single consolidated /api/paralegal.js function (Vercel function limit).
import { createClient } from '@supabase/supabase-js'
import { requireParalegalUser } from './auth.js'
import { dispatchParalegalTool } from './tools.js'
import { createEmailActions } from './emailActions.js'
import { createCalendarActions } from './calendarActions.js'
import { createSupabaseReviews } from './reviews.js'
import { createActionHistory } from './actionHistory.js'
import { createEmailTokenStore } from '../email/tokenStore.js'
import { usableEmailToken } from '../email/connection.js'
import * as graphMail from '../email/graphMail.js'
import { mapSnapshotToTasks } from './snapshot.js'
import { createIncoming } from './incoming.js'
import { isSafeTestingMode } from './safeTestingMode.js'
import { PUBLIC_SUPABASE_URL, PUBLIC_SUPABASE_KEY } from '../../src/mioSupabasePublic.js'

function userDb(req) {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || PUBLIC_SUPABASE_KEY
  return createClient(url, key, { global: { headers: { Authorization: String(req.headers?.authorization || '') } }, auth: { persistSession: false, autoRefreshToken: false } })
}

export async function actionsRoute(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  try {
    const user = await requireParalegalUser(req)
    if (req.method === 'GET') return listHistory(req, res, user)
    if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed.' })

    const body = req.body || {}
    const tasks = mapSnapshotToTasks(body.snapshot || [])

    const calendar = createCalendarActions({ db: userDb(req) })
    const reviews = createSupabaseReviews()
    const history = createActionHistory()
    const emailStore = createEmailTokenStore()
    const email = createEmailActions({ reviews, history, tokenStore: emailStore, connection: usableEmailToken, graphMail })
    const incoming = createIncoming({ tokenStore: emailStore, connection: usableEmailToken, graphMail })
    const safe = isSafeTestingMode()
    // Safe-mode send still enforces the attorney approval gate.
    const safeSendEmail = async (reviewId) => {
      const record = await reviews.load(user.id, reviewId)
      if (!record) throw Object.assign(new Error('Review not found.'), { code: 'REVIEW_NOT_FOUND', statusCode: 404 })
      if (record.approved !== true) throw Object.assign(new Error('This draft has not been approved. The attorney must approve the review card before it can be sent.'), { code: 'REVIEW_NOT_APPROVED', statusCode: 409 })
      return { ok: true, simulated: true, note: 'Safe testing mode: no email was sent.' }
    }

    const ctx = {
      listTasks: async () => ({ source: 'need-to-set', tasks }),
      getTask: async (id) => {
        const task = tasks.find((t) => t.id === id)
        if (!task) throw Object.assign(new Error('Task not found.'), { code: 'TASK_NOT_FOUND', statusCode: 404 })
        return { source: 'need-to-set', task }
      },
      searchEmail: (args) => (safe ? Promise.resolve([]) : email.searchEmail({ userId: user.id, query: args.query })),
      prepareEmail: (args) => email.prepareEmail({ userId: user.id, taskId: args.taskId, action: args.action, instruction: args.instruction, contacts: body.contacts || {}, tasks }),
      sendEmail: (reviewId) => (safe ? safeSendEmail(reviewId) : email.sendEmail({ userId: user.id, reviewId })),
      rejectEmail: (reviewId) => email.rejectEmail({ userId: user.id, reviewId }),
      createCalendarEvent: (args) => calendar.create(args),
      updateCalendarEvent: (eventId, args) => calendar.update(eventId, args),
      incomingRead: async (args) => {
        if (safe) return { byNames: [], resumed: [] }
        const replies = await incoming.readReplies({ userId: user.id, top: Number(args.top) || 20 })
        return incoming.associateByNames(replies, tasks)
      },
    }

    const result = await dispatchParalegalTool(body.tool, body.args || {}, ctx)
    return res.status(200).json({ ok: true, result })
  } catch (error) {
    return res.status(error.statusCode || 500).json({ ok: false, error: error.message || 'Paralegal action failed.' })
  }
}

async function listHistory(req, res, user) {
  const db = userDb(req)
  const { data, error } = await db.from('mio_paralegal_actions').select('*').eq('user_id', user.id).order('created_at', { ascending: false }).limit(100)
  if (error) return res.status(400).json({ ok: false, error: error.message })
  return res.status(200).json({ ok: true, actions: data || [] })
}
