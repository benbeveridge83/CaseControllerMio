import { requireParalegalUser } from '../../lib/paralegal/auth.js'
import { createEmailTokenStore } from '../../lib/email/tokenStore.js'
import { createClient } from '@supabase/supabase-js'
import { PUBLIC_SUPABASE_URL, PUBLIC_SUPABASE_KEY } from '../../src/mioSupabasePublic.js'

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  try {
    const user = await requireParalegalUser(req)
    const ai = Boolean(process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN || process.env.ANTHROPIC_API_KEY || process.env.OPENAI_API_KEY)
    let outlook = false
    try { outlook = (await createEmailTokenStore().listForUser(user.id)).length > 0 } catch { outlook = false }
    let database = false
    let calendar = false
    try {
      const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || PUBLIC_SUPABASE_URL
      const key = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || PUBLIC_SUPABASE_KEY
      const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
      const { error } = await db.from('calendar_events').select('id').limit(1)
      if (!error) { database = true; calendar = true }
    } catch { /* leave false */ }
    return res.status(200).json({ ok: true, status: { ai, outlook, calendar, database } })
  } catch (error) {
    return res.status(error.statusCode || 500).json({ ok: false, error: error.message || 'Status check failed.' })
  }
}