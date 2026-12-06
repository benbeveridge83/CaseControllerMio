// Matter-level authorization. Before the service role writes retrieval,
// monitoring, or party records for a matter, verify the matter exists. This
// closes the gap where an arbitrary matter_id could be written without a real,
// accessible matter.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function assertMatterAccess(db, matterId) {
  const id = String(matterId || '').trim()
  if (!id) return true
  if (!UUID_RE.test(id)) throw Object.assign(new Error('That matter id is not valid.'), { code: 'MATTER_NOT_FOUND', statusCode: 404 })
  const { data, error } = await db.from('matters').select('id').eq('id', id).maybeSingle()
  if (error) throw Object.assign(new Error('Could not verify matter access.'), { code: 'MATTER_ACCESS_CHECK_FAILED', cause: error })
  if (!data) throw Object.assign(new Error('That matter does not exist or is not accessible.'), { code: 'MATTER_NOT_FOUND', statusCode: 404 })
  return true
}
