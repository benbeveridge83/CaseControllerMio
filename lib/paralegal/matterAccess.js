// Matter-level authorization. Before the service role writes retrieval,
// monitoring, or party records for a matter, verify that the REQUESTING USER is
// authorized to access that matter — not merely that the matter id exists in the
// database (which a service-role existence check would confirm for anyone).
//
// The Paralegal is a firm-staff surface (requireParalegalUser already enforces
// the @beveridgelawfirm.com domain), so matter authorization is "the requesting
// user is firm staff AND the matter exists". Re-checking firm staff here keeps
// this guard self-contained rather than trusting the caller's auth path.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const FIRM_DOMAIN = '@beveridgelawfirm.com'

export function isFirmStaffEmail(user) {
  return String(user?.email || '').trim().toLowerCase().endsWith(FIRM_DOMAIN)
}

export async function assertMatterAccess(db, matterId, user) {
  // The requesting user must be authorized (firm staff) to touch any matter.
  if (!isFirmStaffEmail(user)) {
    throw Object.assign(new Error('You are not authorized to access this matter.'), { code: 'MATTER_ACCESS_DENIED', statusCode: 403 })
  }
  const id = String(matterId || '').trim()
  if (!id) return true
  if (!UUID_RE.test(id)) throw Object.assign(new Error('That matter id is not valid.'), { code: 'MATTER_NOT_FOUND', statusCode: 404 })
  const { data, error } = await db.from('matters').select('id').eq('id', id).maybeSingle()
  if (error) throw Object.assign(new Error('Could not verify matter access.'), { code: 'MATTER_ACCESS_CHECK_FAILED', cause: error })
  if (!data) throw Object.assign(new Error('That matter does not exist or is not accessible.'), { code: 'MATTER_NOT_FOUND', statusCode: 404 })
  return true
}
