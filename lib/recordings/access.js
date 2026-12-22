// Department-scoped access control for recordings.
//
// Firm staff are either UNRESTRICTED (no department-membership rows → access to
// every department, e.g. the owner and senior attorneys) or RESTRICTED (one or
// more membership rows → access only to those departments, e.g. a colleague
// granted Personal Injury only). This is enforced at the API layer here and
// mirrored at the database layer by RLS policies in the migration.

// `null` scope = unrestricted (all departments). Otherwise an array of allowed
// department strings.
export function scopeFromMemberships(memberships = []) {
  if (!Array.isArray(memberships) || memberships.length === 0) return null
  return [...new Set(memberships.map((m) => m.department).filter(Boolean))]
}

// Map a matter's `matter_type` to a practice department (mirrors the SQL
// `matter_department()` function in the department migration). Null = not
// classified (visible only to unrestricted users).
export function departmentForMatterType(matterType = '') {
  const t = String(matterType || '').toLowerCase()
  if (t.includes('personal injury') || t.includes(' pi') || t === 'pi') return 'personal_injury'
  if (t.includes('family')) return 'family_law'
  return null
}

export function canAccessDepartment(scope, department) {
  if (scope === null) return true
  return (scope || []).includes(department)
}

// Returns the user's scope, throwing a 403 when they are denied the department.
export async function assertDepartmentAccess({ user, department, loadMemberships }) {
  const memberships = await loadMemberships(user?.id)
  const scope = scopeFromMemberships(memberships)
  if (!canAccessDepartment(scope, department)) {
    throw Object.assign(new Error('You do not have access to this department.'), { code: 'DEPARTMENT_ACCESS_DENIED', statusCode: 403 })
  }
  return scope
}

// Build a Supabase `.in()` filter for the departments a user may read. Returns
// null (no filter) when the user is unrestricted; returns a one-element array
// for a single-department user.
export function scopeFilter(scope) {
  return scope === null ? null : (scope.length ? scope : ['__none__'])
}
