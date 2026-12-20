// Supabase-backed durable review storage for the Need to Set controller.
// Service-role only: the mio_paralegal_reviews table has no public RLS policies.
import { createClient } from '@supabase/supabase-js'
import { PUBLIC_SUPABASE_URL } from '../../src/mioSupabasePublic.js'

function serverConfig(env = process.env) {
  return {
    url: env.SUPABASE_URL || env.VITE_SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || PUBLIC_SUPABASE_URL || '',
    serviceKey: env.SUPABASE_SERVICE_ROLE_KEY || ''
  }
}

export function createSupabaseReviews({ url, serviceKey, supabase = null, env = process.env } = {}) {
  const cfg = url && serviceKey ? { url, serviceKey } : serverConfig(env)
  if (!cfg.url || !cfg.serviceKey) {
    throw Object.assign(new Error('Supabase service role is not configured for review storage.'), { code: 'REVIEWS_STORE_NOT_CONFIGURED' })
  }
  const db = supabase || createClient(cfg.url, cfg.serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })

  async function save(ownerId, record) {
    const { error } = await db.from('mio_paralegal_reviews').upsert({
      id: record.id,
      owner_id: ownerId,
      task_id: record.taskId,
      action: record.action,
      email: record.email,
      task: record.task,
      created_at: record.createdAt,
      expires_at: record.expiresAt,
      approved: record.approved === true,
      approved_at: record.approvedAt || null,
    })
    if (error) throw Object.assign(new Error('Could not save the review.'), { code: 'REVIEWS_SAVE_FAILED', cause: error })
    return true
  }

  async function load(ownerId, id) {
    const { data, error } = await db.from('mio_paralegal_reviews').select('*').eq('id', id).maybeSingle()
    if (error) throw Object.assign(new Error('Could not load the review.'), { code: 'REVIEWS_LOAD_FAILED', cause: error })
    if (!data || data.owner_id !== ownerId) return null
    return {
      id: data.id,
      ownerId: data.owner_id,
      taskId: data.task_id,
      action: data.action,
      email: data.email,
      task: data.task,
      createdAt: data.created_at,
      expiresAt: data.expires_at,
      approved: data.approved === true,
      approvedAt: data.approved_at || null,
    }
  }

  async function approve(ownerId, id) {
    const { data, error } = await db.from('mio_paralegal_reviews').update({ approved: true, approved_at: new Date().toISOString() }).eq('id', id).eq('owner_id', ownerId).select('*').maybeSingle()
    if (error) throw Object.assign(new Error('Could not approve the review.'), { code: 'REVIEWS_APPROVE_FAILED', cause: error })
    return data ? data.approved === true : false
  }

  async function remove(id) {
    const { error } = await db.from('mio_paralegal_reviews').delete().eq('id', id)
    if (error) throw Object.assign(new Error('Could not remove the review.'), { code: 'REVIEWS_REMOVE_FAILED', cause: error })
    return true
  }

  async function list(ownerId) {
    const { data, error } = await db.from('mio_paralegal_reviews').select('*').eq('owner_id', ownerId).order('created_at', { ascending: false }).limit(50)
    if (error) throw Object.assign(new Error('Could not list reviews.'), { code: 'REVIEWS_LIST_FAILED', cause: error })
    return (data || []).map((row) => ({
      id: row.id,
      ownerId: row.owner_id,
      taskId: row.task_id,
      action: row.action,
      email: row.email,
      task: row.task,
      createdAt: row.created_at,
      expiresAt: row.expires_at
    }))
  }

  return Object.freeze({ save, load, approve, remove, list })
}

// In-memory review store for synthetic / no-database previews. Reviews live in a
// module-level map so prepare → send works within a warm serverless instance. This
// is intentionally ephemeral: it never touches a production database and holds no
// confidential data beyond the short review lifetime.
const memoryReviews = new Map()

export function createMemoryReviews() {
  return Object.freeze({
    async save(ownerId, record) {
      memoryReviews.set(String(record.id), { ...record, ownerId })
      return true
    },
    async load(ownerId, id) {
      const r = memoryReviews.get(String(id))
      if (!r || r.ownerId !== ownerId) return null
      return {
        id: r.id,
        ownerId: r.ownerId,
        taskId: r.taskId,
        action: r.action,
        email: r.email,
        task: r.task,
        createdAt: r.createdAt,
        expiresAt: r.expiresAt,
      }
    },
    async remove(id) { memoryReviews.delete(String(id)); return true },
    async list(ownerId) {
      return [...memoryReviews.values()].filter((r) => r.ownerId === ownerId).slice(-50)
    },
  })
}
