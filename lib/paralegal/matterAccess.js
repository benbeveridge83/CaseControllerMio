// Matter-level authorization. Before the service role writes or returns
// retrieval, monitoring, party, email, or Paralegal records for a matter, verify
// that the REQUESTING USER is authorized — not merely that the matter id exists
// (which a service-role existence check would confirm for anyone, bypassing RLS).
//
// Beyond the firm-staff domain gate, this now enforces DEPARTMENT SCOPE (deny by
// default): a PI-restricted user can only touch personal_injury matters, never
// family_law or unclassified matters, even though the underlying queries use the
// service role.

import { createClient } from '@supabase/supabase-js'
import { scopeFromMemberships, canAccessDepartment, canAccessAccounting, departmentForMatterType, isFirmWide } from '../recordings/access.js'
import { PUBLIC_SUPABASE_URL } from '../../src/mioSupabasePublic.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const FIRM_DOMAIN = '@beveridgelawfirm.com'

// Service-role Supabase client for scope lookups (server-only).
export function serviceDb(env = process.env) {
  const url = env.SUPABASE_URL || env.VITE_SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || PUBLIC_SUPABASE_URL || ''
  const key = env.SUPABASE_SERVICE_ROLE_KEY || ''
  if (!url || !key) return null
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

// Firm-wide gate for firm-wide resources (email, OneDrive, accounting). Loads the
// user's membership scope via the service role and throws unless firm-wide.
export async function requireFirmWideForUser(user, env = process.env) {
  const db = serviceDb(env)
  if (!db) throw Object.assign(new Error('Supabase service role is not configured.'), { code: 'SERVICE_NOT_CONFIGURED', statusCode: 503 })
  return assertFirmWideAccess(db, user)
}

export function isFirmStaffEmail(user) {
  return String(user?.email || '').trim().toLowerCase().endsWith(FIRM_DOMAIN)
}

// Load the user's department scope via the service role. FAILS CLOSED: any load
// error (including a missing membership table) returns an empty (denied) scope.
// The migration must be applied before the code so the table exists.
export async function departmentScopeForUser(db, userId) {
  if (!db || !userId) return []
  const { data, error } = await db.from('mio_department_memberships').select('department').eq('user_id', userId)
  if (error) return []
  return scopeFromMemberships((data || []).map((m) => ({ department: m.department })))
}

export async function assertMatterAccess(db, matterId, user) {
  // The requesting user must be authorized (firm staff) to touch any matter.
  if (!isFirmStaffEmail(user)) {
    throw Object.assign(new Error('You are not authorized to access this matter.'), { code: 'MATTER_ACCESS_DENIED', statusCode: 403 })
  }
  const id = String(matterId || '').trim()
  if (!id) return true
  if (!UUID_RE.test(id)) throw Object.assign(new Error('That matter id is not valid.'), { code: 'MATTER_NOT_FOUND', statusCode: 404 })
  const { data, error } = await db.from('matters').select('id, department, matter_type').eq('id', id).maybeSingle()
  if (error) throw Object.assign(new Error('Could not verify matter access.'), { code: 'MATTER_ACCESS_CHECK_FAILED', cause: error })
  if (!data) throw Object.assign(new Error('That matter does not exist or is not accessible.'), { code: 'MATTER_NOT_FOUND', statusCode: 404 })
  const department = data.department || departmentForMatterType(data.matter_type)
  const scope = await departmentScopeForUser(db, user?.id)
  if (!canAccessDepartment(scope, department)) {
    throw Object.assign(new Error('You do not have access to this matter\'s department.'), { code: 'DEPARTMENT_ACCESS_DENIED', statusCode: 403 })
  }
  return true
}

// Firm-wide (accounting) gate: throws for department-restricted or denied users.
export async function assertFirmWideAccess(db, user) {
  if (!isFirmStaffEmail(user)) {
    throw Object.assign(new Error('You are not authorized for this action.'), { code: 'MATTER_ACCESS_DENIED', statusCode: 403 })
  }
  const scope = await departmentScopeForUser(db, user?.id)
  if (!canAccessAccounting(scope)) {
    throw Object.assign(new Error('This action requires firm-wide access.'), { code: 'FIRM_WIDE_REQUIRED', statusCode: 403 })
  }
  return true
}

export { isFirmWide }
