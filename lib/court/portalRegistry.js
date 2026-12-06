// Court portal registry. The registry lists which portals Mio can talk to;
// credentials for each portal are stored separately (encrypted, service-role).
import { createClient } from '@supabase/supabase-js'
import { PUBLIC_SUPABASE_URL } from '../../src/mioSupabasePublic.js'

// Independent research findings for the Texas Gulf Coast county portals (Dec 2026).
// None of these counties publishes a free public API; records access is via a
// web portal (browser automation / Computer Use) or a paid service (Re:SearchTX,
// iDocket). Details marked "verify via portal account" require the attorney's own
// login to confirm, because the portal surfaces them only after authentication.
export const PORTAL_KNOWLEDGE = Object.freeze({
  'Harris County': {
    county: 'Harris County',
    clerk: 'District Clerk',
    baseUrl: 'https://www.hcdistrictclerk.com/',
    recordsEntry: 'Docket Search / Search our Records and Documents (email + password login)',
    system: 'County web portal (Harris DCO)',
    auth: 'Email + password; MFA not confirmed publicly',
    api: 'No public API',
    automation: 'Computer Use (browser) or paid service (Re:SearchTX / iDocket)',
    fees: 'Basic docket search generally free; certified copies carry fees',
    restrictions: 'Verify portal terms before automated access; respect rate limits and session limits',
  },
  'Brazoria County': {
    county: 'Brazoria County',
    clerk: 'District Clerk',
    baseUrl: 'https://www.brazoriacountytx.gov/',
    recordsEntry: 'District Clerk → Attorney Portal (login) and Case Search',
    system: 'County web portal (Attorney Portal / Case Search)',
    auth: 'Attorney portal login (username + password); MFA verify via portal account',
    api: 'No public API',
    automation: 'Computer Use (browser) or paid service (Re:SearchTX / iDocket)',
    fees: 'Search typically free; document copies may carry per-page fees',
    restrictions: 'Verify portal terms and any attorney-account requirements before automated access',
  },
  'Galveston County': {
    county: 'Galveston County',
    clerk: 'District Clerk',
    baseUrl: 'https://www.galvestoncountytx.gov/',
    recordsEntry: 'District Clerk records search (county portal; bot-protected, requires browser)',
    system: 'County web portal',
    auth: 'Portal login (verify via portal account); MFA verify via portal account',
    api: 'No public API',
    automation: 'Computer Use (browser) or paid service (Re:SearchTX / iDocket)',
    fees: 'Search typically free; certified copies carry fees',
    restrictions: 'Portal returns 403 to automated scrapers — use Computer Use with a real browser session',
  },
})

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

  // Research knowledge merged onto each portal row; never touches the DB.
  function infoFor(county = '') {
    return PORTAL_KNOWLEDGE[county] || null
  }

  async function listWithKnowledge({ enabledOnly = true } = {}) {
    const rows = await list({ enabledOnly })
    return rows.map((row) => ({ ...row, knowledge: infoFor(row.county) }))
  }

  return Object.freeze({ list, listWithKnowledge, add, update, infoFor })
}
