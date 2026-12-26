// Interim boundary for recordings while live ingestion and matter-level
// cross-department writes are being independently verified in staging.
// Restricted department users may read their authorized communication rows;
// each data handler must ALSO perform the existing per-record/department check.
const DEPT_READ = new Set(['list', 'get', 'matter', 'department_summary', 'department_list'])
export function assertRecordingsActionScope(action, scope) {
  if (action === 'my_scope') return
  if (Array.isArray(scope) && scope.includes('*')) return
  const hasDepartment = Array.isArray(scope) && scope.some(s => s === 'family_law' || s === 'personal_injury')
  if (hasDepartment && DEPT_READ.has(action)) return
  throw Object.assign(new Error('This recordings action requires additional access.'), {
    code: 'RECORDINGS_ACTION_DENIED', statusCode: 403,
  })
}
