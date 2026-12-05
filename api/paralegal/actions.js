// Paralegal action route: dispatch model-independent tools (email/calendar).
import { createClient } from '@supabase/supabase-js'
import { requireParalegalUser } from '../../lib/paralegal/auth.js'
import { dispatchParalegalTool } from '../../lib/paralegal/tools.js'
import { createEmailActions } from '../../lib/paralegal/emailActions.js'
import { createCalendarActions } from '../../lib/paralegal/calendarActions.js'
import { createSupabaseReviews } from '../../lib/paralegal/reviews.js'
import { createActionHistory } from '../../lib/paralegal/actionHistory.js'
import { createEmailTokenStore } from '../../lib/email/tokenStore.js'
import { usableEmailToken } from '../../lib/email/connection.js'
import * as graphMail from '../../lib/email/graphMail.js'
import { mapSnapshotToTasks } from '../../lib/paralegal/snapshot.js'
import { PUBLIC_SUPABASE_URL, PUBLIC_SUPABASE_KEY } from '../../src/mioSupabasePublic.js'

function userDb(req) {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || PUBLIC_SUPABASE_KEY
  return createClient(url, key, { global: { headers: { Authorization: String(req.headers?.authorization || '') } }, auth: { persistSession: false, autoRefreshToken: false } })
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed.' })
  try {
    const user = await requireParalegalUser(req)
    const body = req.body || {}
    const tasks = mapSnapshotToTasks(body.snapshot || [])

    const calendar = createCalendarActions({ db: userDb(req) })
    const reviews = createSupabaseReviews()
    const history = createActionHistory()
    const email = createEmailActions({ reviews, history, tokenStore: createEmailTokenStore(), connection: usableEmailToken, graphMail })

    const ctx = {
      listTasks: async () => ({ source: 'need-to-set', tasks }),
      getTask: async (id) => {
        const task = tasks.find((t) => t.id === id)
        if (!task) throw Object.assign(new Error('Task not found.'), { code: 'TASK_NOT_FOUND', statusCode: 404 })
        return { source: 'need-to-set', task }
      },
      searchEmail: (args) => email.searchEmail({ userId: user.id, query: args.query }),
      prepareEmail: (args) => email.prepareEmail({ userId: user.id, taskId: args.taskId, action: args.action, instruction: args.instruction, contacts: body.contacts || {}, tasks }),
      sendEmail: (reviewId) => email.sendEmail({ userId: user.id, reviewId }),
      createCalendarEvent: (args) => calendar.create(args),
      updateCalendarEvent: (eventId, args) => calendar.update(eventId, args),
    }

    const result = await dispatchParalegalTool(body.tool, body.args || {}, ctx)
    return res.status(200).json({ ok: true, result })
  } catch (error) {
    return res.status(error.statusCode || 500).json({ ok: false, error: error.message || 'Paralegal action failed.' })
  }
}
