// Persistent Paralegal work tracking: assignments (with matter-specific subtasks)
// and proposed billing activities. Mirrors reviews.js: Supabase-backed when a
// service role is configured, otherwise an ephemeral in-memory store so the
// synthetic / no-database preview keeps working without production credentials.
import { createClient } from '@supabase/supabase-js'
import { PUBLIC_SUPABASE_URL } from '../../src/mioSupabasePublic.js'

function serverConfig(env = process.env) {
  return {
    url: env.SUPABASE_URL || env.VITE_SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || PUBLIC_SUPABASE_URL || '',
    serviceKey: env.SUPABASE_SERVICE_ROLE_KEY || '',
  }
}

function mapAssignment(row) {
  return {
    id: row.id,
    userId: row.user_id,
    instruction: row.instruction,
    status: row.status,
    matterIds: Array.isArray(row.matter_ids) ? row.matter_ids : [],
    parentId: row.parent_id || null,
    completionSummary: row.completion_summary || '',
    error: row.error || '',
    awaiting: row.awaiting || '',
    followUpDate: row.follow_up_date || null,
    nextAction: row.next_action || '',
    followUps: Array.isArray(row.follow_ups) ? row.follow_ups : [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at || null,
  }
}

function mapItem(row) {
  return {
    id: row.id,
    assignmentId: row.assignment_id,
    userId: row.user_id,
    matterId: row.matter_id || null,
    description: row.description,
    status: row.status,
    createdAt: row.created_at,
    completedAt: row.completed_at || null,
  }
}

function mapBilling(row) {
  return {
    id: row.id,
    userId: row.user_id,
    matterId: row.matter_id || null,
    assignmentId: row.assignment_id || null,
    itemId: row.item_id || null,
    activityDate: row.activity_date,
    description: row.description,
    aiDurationMs: Number(row.ai_duration_ms) || 0,
    suggestedDurationMs: Number(row.suggested_duration_ms) || 0,
    durationBasis: row.duration_basis || '',
    reviewDurationMs: row.review_duration_ms != null ? Number(row.review_duration_ms) : null,
    classification: row.classification || '',
    suggestionBasis: row.suggestion_basis || '',
    references: Array.isArray(row.refs) ? row.refs : [],
    reviewStatus: row.review_status,
    reviewingUserId: row.reviewing_user_id || null,
    approvedDurationMs: row.approved_duration_ms != null ? Number(row.approved_duration_ms) : null,
    billingEntryId: row.billing_entry_id || '',
    createdAt: row.created_at,
    reviewedAt: row.reviewed_at || null,
  }
}

export function createSupabaseWorkTracker({ url, serviceKey, supabase = null, env = process.env } = {}) {
  const cfg = url && serviceKey ? { url, serviceKey } : serverConfig(env)
  if (!cfg.url || !cfg.serviceKey) {
    throw Object.assign(new Error('Supabase service role is not configured for work tracking.'), { code: 'WORK_TRACKER_NOT_CONFIGURED' })
  }
  const db = supabase || createClient(cfg.url, cfg.serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })

  return Object.freeze({
    async createAssignment({ userId, instruction, matterIds = [], parentId = null }) {
      const { data, error } = await db.from('mio_paralegal_assignments').insert({ user_id: userId, instruction, matter_ids: matterIds, parent_id: parentId }).select('*').single()
      if (error) throw Object.assign(new Error('Could not create the assignment.'), { code: 'ASSIGNMENT_CREATE_FAILED', cause: error })
      return mapAssignment(data)
    },
    async listAssignments(userId) {
      const { data, error } = await db.from('mio_paralegal_assignments').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(200)
      if (error) throw Object.assign(new Error('Could not list assignments.'), { code: 'ASSIGNMENT_LIST_FAILED', cause: error })
      return (data || []).map(mapAssignment)
    },
    async getAssignment(userId, id) {
      const { data, error } = await db.from('mio_paralegal_assignments').select('*').eq('id', id).eq('user_id', userId).maybeSingle()
      if (error) throw Object.assign(new Error('Could not load the assignment.'), { code: 'ASSIGNMENT_LOAD_FAILED', cause: error })
      return data ? mapAssignment(data) : null
    },
    async updateAssignment(userId, id, patch = {}) {
      const row = {}
      if (patch.status !== undefined) row.status = patch.status
      if (patch.matterIds !== undefined) row.matter_ids = patch.matterIds
      if (patch.completionSummary !== undefined) row.completion_summary = patch.completionSummary
      if (patch.error !== undefined) row.error = patch.error
      if (patch.completedAt !== undefined) row.completed_at = patch.completedAt
      if (patch.awaiting !== undefined) row.awaiting = patch.awaiting
      if (patch.followUpDate !== undefined) row.follow_up_date = patch.followUpDate
      if (patch.nextAction !== undefined) row.next_action = patch.nextAction
      if (patch.followUps !== undefined) row.follow_ups = Array.isArray(patch.followUps) ? patch.followUps : []
      row.updated_at = new Date().toISOString()
      const { data, error } = await db.from('mio_paralegal_assignments').update(row).eq('id', id).eq('user_id', userId).select('*').maybeSingle()
      if (error) throw Object.assign(new Error('Could not update the assignment.'), { code: 'ASSIGNMENT_UPDATE_FAILED', cause: error })
      return data ? mapAssignment(data) : null
    },
    async createItem({ userId, assignmentId, matterId = null, description }) {
      const { data, error } = await db.from('mio_paralegal_assignment_items').insert({ user_id: userId, assignment_id: assignmentId, matter_id: matterId, description }).select('*').single()
      if (error) throw Object.assign(new Error('Could not create the subtask.'), { code: 'ITEM_CREATE_FAILED', cause: error })
      return mapItem(data)
    },
    async listItems(userId, assignmentId = null) {
      let query = db.from('mio_paralegal_assignment_items').select('*').eq('user_id', userId).order('created_at', { ascending: true }).limit(500)
      if (assignmentId) query = query.eq('assignment_id', assignmentId)
      const { data, error } = await query
      if (error) throw Object.assign(new Error('Could not list subtasks.'), { code: 'ITEM_LIST_FAILED', cause: error })
      return (data || []).map(mapItem)
    },
    async updateItem(userId, itemId, patch = {}) {
      const row = {}
      if (patch.status !== undefined) row.status = patch.status
      if (patch.completedAt !== undefined) row.completed_at = patch.completedAt
      const { data, error } = await db.from('mio_paralegal_assignment_items').update(row).eq('id', itemId).eq('user_id', userId).select('*').maybeSingle()
      if (error) throw Object.assign(new Error('Could not update the subtask.'), { code: 'ITEM_UPDATE_FAILED', cause: error })
      return data ? mapItem(data) : null
    },
    async createBillingActivity(fields = {}) {
      const row = {
        user_id: fields.userId,
        matter_id: fields.matterId || null,
        assignment_id: fields.assignmentId || null,
        item_id: fields.itemId || null,
        activity_date: fields.activityDate || new Date().toISOString(),
        description: fields.description || '',
        ai_duration_ms: Number(fields.aiDurationMs) || 0,
        suggested_duration_ms: Number(fields.suggestedDurationMs) || 0,
        duration_basis: fields.durationBasis || '',
        review_duration_ms: fields.reviewDurationMs != null ? Number(fields.reviewDurationMs) : null,
        classification: fields.classification || '',
        suggestion_basis: fields.suggestionBasis || '',
        refs: Array.isArray(fields.references) ? fields.references : [],
      }
      const { data, error } = await db.from('mio_paralegal_billing_activities').insert(row).select('*').single()
      if (error) throw Object.assign(new Error('Could not create the proposed billing activity.'), { code: 'BILLING_CREATE_FAILED', cause: error })
      return mapBilling(data)
    },
    async listBillingActivities(userId, { status = null, matterId = null } = {}) {
      let query = db.from('mio_paralegal_billing_activities').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(500)
      if (status) query = query.eq('review_status', status)
      if (matterId) query = query.eq('matter_id', matterId)
      const { data, error } = await query
      if (error) throw Object.assign(new Error('Could not list billing activities.'), { code: 'BILLING_LIST_FAILED', cause: error })
      return (data || []).map(mapBilling)
    },
    async reviewBillingActivity(userId, id, patch = {}) {
      const row = { review_status: patch.reviewStatus || 'reviewed', reviewed_at: new Date().toISOString() }
      if (patch.approvedDurationMs !== undefined) row.approved_duration_ms = Number(patch.approvedDurationMs) || null
      if (patch.reviewingUserId !== undefined) row.reviewing_user_id = patch.reviewingUserId
      if (patch.billingEntryId !== undefined) row.billing_entry_id = patch.billingEntryId
      if (patch.description !== undefined) row.description = patch.description
      if (patch.suggestedDurationMs !== undefined) row.suggested_duration_ms = Number(patch.suggestedDurationMs) || 0
      const { data, error } = await db.from('mio_paralegal_billing_activities').update(row).eq('id', id).eq('user_id', userId).select('*').maybeSingle()
      if (error) throw Object.assign(new Error('Could not review the billing activity.'), { code: 'BILLING_REVIEW_FAILED', cause: error })
      return data ? mapBilling(data) : null
    },
    async listExistingBillingKeys(userId) {
      // Existing (possibly manually-created) billing entries, used for duplicate
      // detection. Returns matterId|description|date keys.
      const { data, error } = await db.from('mio_billing_entries').select('matter_id, description, entry_date').eq('user_id', userId).limit(1000)
      if (error) return []
      return (data || []).map((r) => ({ matterId: r.matter_id || '', description: String(r.description || '').trim().toLowerCase(), date: String(r.entry_date || '').slice(0, 10) }))
    },
    async postBillingEntry({ userId, activity, rate = 0 }) {
      // Idempotent: post to Mio's billing entries exactly once per approved activity.
      if (activity.billingEntryId) return activity.billingEntryId
      const entryId = `paralegal:${activity.id}`
      const hours = (Number(activity.approvedDurationMs) || 0) / 3600000
      const billRate = Number(rate) || 0
      if (hours <= 0) throw Object.assign(new Error('Set an approved billable duration before approving — a zero-dollar entry will not be created.'), { code: 'BILLING_DURATION_REQUIRED', statusCode: 400 })
      if (billRate <= 0) throw Object.assign(new Error('Set a positive billing rate before approving — a zero-dollar entry will not be created.'), { code: 'BILLING_RATE_REQUIRED', statusCode: 400 })
      const amount = Number((hours * billRate).toFixed(2))
      const row = {
        user_id: userId,
        id: entryId,
        matter_id: activity.matterId || null,
        entry_date: String(activity.activityDate || new Date().toISOString()).slice(0, 10),
        description: activity.description || '',
        matter_step: activity.classification || null,
        billing_time: Number(hours.toFixed(2)),
        rate: billRate,
        amount,
        do_not_bill: false,
        payload: { ...activity, source: 'paralegal_billing_activity', posted_at: new Date().toISOString() },
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }
      const { error } = await db.from('mio_billing_entries').upsert(row, { onConflict: 'user_id,id' })
      if (error) throw Object.assign(new Error('Could not post the billing entry.'), { code: 'BILLING_POST_FAILED', cause: error })
      return entryId
    },
    async associateIncoming(userId, responses = []) {
      const { data, error } = await db.from('mio_paralegal_assignments').select('*').eq('user_id', userId)
      if (error) return []
      const awaiting = (data || []).map(mapAssignment).filter((a) => a.status === 'awaiting')
      const associations = []
      for (const response of responses) {
        const r = resolveIncomingResponse(awaiting, response)
        if (r.assignment) {
          await db.from('mio_paralegal_assignments')
            .update({ status: 'in_progress', next_action: r.nextAction, updated_at: new Date().toISOString() })
            .eq('id', r.assignment.id).eq('user_id', userId)
          associations.push({ assignmentId: r.assignment.id, nextAction: r.nextAction })
        }
      }
      return associations
    },
  })
}

// In-memory work tracker for synthetic / no-database previews. Ephemeral, never
// touches a production database.
const mem = { assignments: new Map(), items: new Map(), billing: new Map() }
function uid() { return (globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`) }

export function createMemoryWorkTracker() {
  return Object.freeze({
    async createAssignment({ userId, instruction, matterIds = [], parentId = null }) {
      const now = new Date().toISOString()
      const a = { id: uid(), userId, instruction, status: 'running', matterIds: [...matterIds], parentId, completionSummary: '', error: '', awaiting: '', followUpDate: null, nextAction: '', followUps: [], createdAt: now, updatedAt: now, completedAt: null }
      mem.assignments.set(a.id, a)
      return a
    },
    async listAssignments(userId) { return [...mem.assignments.values()].filter((a) => a.userId === userId).sort((x, y) => y.createdAt.localeCompare(x.createdAt)) },
    async getAssignment(userId, id) { const a = mem.assignments.get(id); return a && a.userId === userId ? a : null },
    async updateAssignment(userId, id, patch = {}) {
      const a = mem.assignments.get(id)
      if (!a || a.userId !== userId) return null
      Object.assign(a, patch, { updatedAt: new Date().toISOString() })
      return a
    },
    async createItem({ userId, assignmentId, matterId = null, description }) {
      const now = new Date().toISOString()
      const i = { id: uid(), assignmentId, userId, matterId, description, status: 'pending', createdAt: now, completedAt: null }
      mem.items.set(i.id, i)
      return i
    },
    async listItems(userId, assignmentId = null) { return [...mem.items.values()].filter((i) => i.userId === userId && (!assignmentId || i.assignmentId === assignmentId)) },
    async updateItem(userId, itemId, patch = {}) { const i = mem.items.get(itemId); if (!i || i.userId !== userId) return null; Object.assign(i, patch); return i },
    async createBillingActivity(fields = {}) {
      const now = new Date().toISOString()
      const b = {
        id: uid(), userId: fields.userId, matterId: fields.matterId || null, assignmentId: fields.assignmentId || null, itemId: fields.itemId || null,
        activityDate: fields.activityDate || now, description: fields.description || '', aiDurationMs: Number(fields.aiDurationMs) || 0,
        suggestedDurationMs: Number(fields.suggestedDurationMs) || 0, durationBasis: fields.durationBasis || '', reviewDurationMs: fields.reviewDurationMs != null ? Number(fields.reviewDurationMs) : null,
        classification: fields.classification || '', suggestionBasis: fields.suggestionBasis || '', references: Array.isArray(fields.references) ? fields.references : [], reviewStatus: 'proposed',
        reviewingUserId: null, approvedDurationMs: null, billingEntryId: '', createdAt: now, reviewedAt: null,
      }
      mem.billing.set(b.id, b)
      return b
    },
    async listBillingActivities(userId, { status = null, matterId = null } = {}) {
      return [...mem.billing.values()].filter((b) => b.userId === userId && (!status || b.reviewStatus === status) && (!matterId || b.matterId === matterId)).sort((x, y) => y.createdAt.localeCompare(x.createdAt))
    },
    async reviewBillingActivity(userId, id, patch = {}) {
      const b = mem.billing.get(id)
      if (!b || b.userId !== userId) return null
      Object.assign(b, { reviewStatus: patch.reviewStatus || 'reviewed', reviewedAt: new Date().toISOString() })
      if (patch.approvedDurationMs !== undefined) b.approvedDurationMs = Number(patch.approvedDurationMs) || null
      if (patch.reviewingUserId !== undefined) b.reviewingUserId = patch.reviewingUserId
      if (patch.billingEntryId !== undefined) b.billingEntryId = patch.billingEntryId
      if (patch.description !== undefined) b.description = patch.description
      if (patch.suggestedDurationMs !== undefined) b.suggestedDurationMs = Number(patch.suggestedDurationMs) || 0
      return b
    },
    async postBillingEntry({ activity, rate = 0 }) {
      // Synthetic: validate positive duration + rate; return a deterministic id.
      const hours = (Number(activity.approvedDurationMs) || 0) / 3600000
      if (hours <= 0) throw Object.assign(new Error('Set an approved billable duration before approving.'), { code: 'BILLING_DURATION_REQUIRED', statusCode: 400 })
      if (Number(rate) <= 0) throw Object.assign(new Error('Set a positive billing rate before approving.'), { code: 'BILLING_RATE_REQUIRED', statusCode: 400 })
      return activity.billingEntryId || `paralegal:${activity.id}`
    },
    async listExistingBillingKeys() { return [] },
    async associateIncoming(userId, responses = []) {
      const awaiting = [...mem.assignments.values()].filter((a) => a.userId === userId && a.status === 'awaiting')
      const associations = []
      for (const response of responses) {
        const r = resolveIncomingResponse(awaiting, response)
        if (r.assignment) {
          const a = mem.assignments.get(r.assignment.id)
          if (a) { Object.assign(a, { status: 'in_progress', nextAction: r.nextAction, updatedAt: new Date().toISOString() }); associations.push({ assignmentId: a.id, nextAction: r.nextAction }) }
        }
      }
      return associations
    },
  })
}

// Resolve a work tracker for the current environment (service role when available,
// otherwise the in-memory synthetic store).
export function createWorkTracker(env = process.env) {
  const cfg = serverConfig(env)
  return cfg.url && cfg.serviceKey ? createSupabaseWorkTracker({ url: cfg.url, serviceKey: cfg.serviceKey }) : createMemoryWorkTracker()
}

// Match an incoming message (email subject/body or court response) to an outstanding
// (awaiting) assignment. Prefers an exact matter match, then falls back to a
// court/hearing keyword match. Pure and unit-testable.
export function matchIncomingResponse(assignments = [], response = {}) {
  const subject = String(response.subject || response.text || response.body || '').toLowerCase()
  const matterId = response.matterId ? String(response.matterId) : ''
  const awaiting = (assignments || []).filter((a) => a.status === 'awaiting')
  if (!awaiting.length) return null
  if (matterId) {
    const byMatter = awaiting.find((a) => (a.matterIds || []).includes(matterId))
    if (byMatter) return byMatter
  }
  const keyword = /court|hearing|response|confirmation|order|setting/i.test(subject)
  if (!keyword) return null
  return awaiting.find((a) => /court|hearing|response|approval/i.test(a.awaiting || '')) || null
}

// Resolve an incoming response: decide whether to resume a matched assignment and
// what the next required action is. Pure and unit-testable.
export function resolveIncomingResponse(assignments = [], response = {}) {
  const match = matchIncomingResponse(assignments, response)
  if (!match) return { assignment: null, resume: false, nextAction: '' }
  return {
    assignment: match,
    resume: true,
    nextAction: match.nextAction || `Follow up on the ${match.awaiting || 'outstanding item'} now that a response arrived.`,
  }
}

