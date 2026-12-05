// Court portal registry. The registry lists which portals Mio can talk to;
// credentials for each portal are stored separately (encrypted, service-role).
import { createClient } from '@supabase/supabase-js'
import { PUBLIC_SUPABASE_URL } from '../../src/mioSupabasePublic.js'

export function createPortalRegistry({ url, serviceKey, supabase = null, env = process.env } = {}) {
  const cfg = url && serviceKey
    ? { url, serviceKey }
    : { url: env.SUPABASE_URL || env.VITE_SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || PUBLIC_SUPABASE_URL || '', serviceKey: env.SUPABASE_SERVICE_ROLE_KEY || '' }
  if (!cfg.url || !cfg.serviceKey) {
    throw Object.assign(new Error('Supabase service role is not configured for court portals.'), { code: 'COURT_PORTALS_NOT_CONFIGURED' })
  }
  const db = supabase || createClient(cfg.url, cfg.serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })

  async function list({ enabledOnly = true } = {}) {
    let query = db.from('mio_court_portals').select('id, county, clerk, portal_type, base_url, auth_method, enabled').order('county')
    if (enabledOnly) query = query.eq('enabled', true)
    const { data, error } = await query
    if (error) throw Object.assign(new Error('Could not list court portals.'), { code: 'COURT_PORTALS_LIST_FAILED', cause: error })
    return data || []
  }

  async function add(portal) {
    const { data, error } = await db.from('mio_court_portals').insert({
      county: String(portal.county || ''),
      clerk: portal.clerk || 'District Clerk',
      portal_type: portal.portal_type || 'web',
      base_url: portal.base_url || null,
      auth_method: portal.auth_method || 'password',
      enabled: portal.enabled !== false,
    }).select('id').single()
    if (error) throw Object.assign(new Error('Could not add court portal.'), { code: 'COURT_PORTALS_ADD_FAILED', cause: error })
    return data
  }

  async function update(id, patch = {}) {
    const { error } = await db.from('mio_court_portals').update(patch).eq('id', id)
    if (error) throw Object.assign(new Error('Could not update court portal.'), { code: 'COURT_PORTALS_UPDATE_FAILED', cause: error })
    return true
  }

  return Object.freeze({ list, add, update })
}
