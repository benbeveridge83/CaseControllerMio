import { emailKey, fail } from './security.js'

export async function staffUser(db, req) {
  const bearer = /^Bearer\s+(\S+)$/i.exec(String(req.headers?.authorization || ''))
  if (!bearer) fail('Sign in to Mio as firm staff.', 401)
  const { data, error } = await db.auth.getUser(bearer[1])
  const user = data?.user
  if (error || !user?.email_confirmed_at || !emailKey(user.email).endsWith('@beveridgelawfirm.com')) {
    fail('A verified firm staff account is required.', 403)
  }
  const staff = await db.from('mio_pnc_staff').select('user_id').eq('user_id', user.id).maybeSingle()
  if (staff.error) throw staff.error
  if (!staff.data) fail('This staff account is not enrolled for client workflows.', 403)
  return user
}
