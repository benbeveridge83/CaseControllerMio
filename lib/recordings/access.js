// Department-scoped access control for recordings (DENY BY DEFAULT).
//
// Access is granted explicitly via mio_department_memberships rows:
//   department = '*'                → firm-wide (all departments + accounting)
//   department = 'personal_injury'  → Personal Injury only
//   (no rows)                       → DENIED (nothing)
// Absence of a membership never grants access. A firm-wide grant must be issued
// by an authorized administrator. Mirrored by SQL functions + RLS in the
// department migration.

export const FIRM_WIDE = '*'

// Returns the user's grant set. '*' means firm-wide; an empty array means denied.
export function scopeFromMemberships(memberships = []) {
  const depts = [...new Set((Array.isArray(memberships) ? memberships : []).map((m) => m.department).filter(Boolean))]
  if (depts.includes(FIRM_WIDE)) return [FIRM_WIDE]
  return depts
}

export function isFirmWide(scope) {
  return Array.isArray(scope) && scope.includes(FIRM_WIDE)
}

// Map a matter's `matter_type` to a practice department (mirrors the SQL
// `matter_department()` function in the department migration). Null = not
// classified (visible only to firm-wide users).
export function departmentForMatterType(matterType = '') {
  const t = String(matterType || '').toLowerCase()
  if (t.includes('personal injury') || t.includes(' pi') || t === 'pi') return 'personal_injury'
  if (t.includes('family')) return 'family_law'
  return null
}

// Deny by default: false for an empty (denied) scope or a non-matching department.
export function canAccessDepartment(scope, department) {
  if (isFirmWide(scope)) return true
  return Boolean(department) && (scope || []).includes(department)
}

// Accounting is firm-wide only — department-restricted users are denied entirely.
export function canAccessAccounting(scope) {
  return isFirmWide(scope)
}

// Throws unless the user's grants permit the department (deny by default).
export async function assertDepartmentAccess({ user, department, loadMemberships }) {
  const scope = scopeFromMemberships(await loadMemberships(user?.id))
  if (!canAccessDepartment(scope, department)) {
    throw Object.assign(new Error('You do not have access to this department.'), { code: 'DEPARTMENT_ACCESS_DENIED', statusCode: 403 })
  }
  return scope
}

// Throws unless the user holds a firm-wide grant (required to manage memberships
// or access firm-wide accounting).
export async function assertFirmWide({ user, loadMemberships }) {
  const scope = scopeFromMemberships(await loadMemberships(user?.id))
  if (!isFirmWide(scope)) {
    throw Object.assign(new Error('This action requires firm-wide access.'), { code: 'FIRM_WIDE_REQUIRED', statusCode: 403 })
  }
  return scope
}

// Build a department filter for list queries. Firm-wide → no filter; a
// department scope → those departments; denied → a sentinel that matches nothing.
export function scopeFilter(scope) {
  if (isFirmWide(scope)) return null
  return scope.length ? scope : ['__none__']
}
