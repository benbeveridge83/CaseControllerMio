// Read-only Sangoma CDR transport and conservative call-leg grouping.
// Do not register this as a live provider until authenticated staging tests,
// complete-call reconciliation, and audio/voicemail access have been verified.
const scope = 'gql:cdr:read'
const fields = 'uniqueid linkedid sequence calldate src dst did dcontext channel dstchannel lastapp lastdata duration billsec disposition recordingfile'
const query = `query CdrPage($first: Int!, $after: Int!, $startDate: String!, $endDate: String!) {
  fetchAllCdrs(first: $first, after: $after, startDate: $startDate, endDate: $endDate) {
    cdrs { ${fields} } totalCount status
  }
}`

function fail(code, message) { return Object.assign(new Error(message), { code }) }
function httpsUrl(value) {
  let url
  try { url = new URL(value) } catch { throw fail('SANGOMA_CONFIG', 'Invalid PBX API endpoint.') }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
    throw fail('SANGOMA_CONFIG', 'PBX API endpoints must be clean HTTPS URLs.')
  return url
}
function dateOnly(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)
    || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,10) !== value)
    throw fail('SANGOMA_RANGE', 'Use valid YYYY-MM-DD date bounds.')
  return value
}
function positiveInt(value, cap) {
  if (!Number.isInteger(value) || value < 1 || value > cap)
    throw fail('SANGOMA_CONFIG', 'Invalid CDR paging or timeout configuration.')
  return value
}
function rowKey(row) {
  const id = String(row?.uniqueid || '').trim()
  const seq = String(row?.sequence ?? '').trim()
  if (!id || !seq) throw fail('SANGOMA_SCHEMA', 'CDR leg is missing stable identity.')
  return JSON.stringify([id, seq])
}

export function createSangomaCdrClient({
  tokenUrl, graphqlUrl, clientId, clientSecret, fetchImpl = globalThis.fetch,
  pageSize = 100, maxPages = 50, timeoutMs = 12000,
} = {}) {
  const tokenEndpoint = httpsUrl(tokenUrl)
  const graphEndpoint = httpsUrl(graphqlUrl)
  if (tokenEndpoint.origin !== graphEndpoint.origin ||
      !tokenEndpoint.pathname.endsWith('/admin/api/api/token') ||
      !graphEndpoint.pathname.endsWith('/admin/api/api/gql') ||
      !clientId || !clientSecret || typeof fetchImpl !== 'function')
    throw fail('SANGOMA_CONFIG', 'Incomplete or inconsistent PBX API configuration.')
  positiveInt(pageSize, 500); positiveInt(maxPages, 100); positiveInt(timeoutMs, 30000)
  let token = null, expiresAt = 0

  async function request(url, options) {
    let response
    try {
      response = await fetchImpl(url.href, {
        ...options, redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
      })
    } catch { throw fail('SANGOMA_UNREACHABLE', 'PBX API connection failed.') }
    if (!response.ok) throw fail(
      response.status === 401 || response.status === 403 ? 'SANGOMA_AUTH' : 'SANGOMA_HTTP',
      'PBX API request failed.'
    )
    try { return await response.json() } catch { throw fail('SANGOMA_SCHEMA', 'PBX API returned invalid JSON.') }
  }

  async function accessToken() {
    if (token && Date.now() < expiresAt) return token
    const data = await request(tokenEndpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret, scope }),
    })
    if (typeof data?.access_token !== 'string' || !data.access_token || /[\r\n]/.test(data.access_token))
      throw fail('SANGOMA_AUTH', 'PBX access token was not issued.')
    if (data.token_type && String(data.token_type).toLowerCase() !== 'bearer')
      throw fail('SANGOMA_AUTH', 'Unexpected PBX token type.')
    token = data.access_token
    const seconds = Number(data.expires_in)
    expiresAt = Date.now() + (Number.isFinite(seconds) ? Math.max(0, seconds - 30) * 1000 : 0)
    return token
  }

  async function readPage(variables) {
    let data
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        data = await request(graphEndpoint, {
          method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: 'Bearer ' + await accessToken() },
          body: JSON.stringify({ query, variables }),
        })
        break
      } catch (error) {
        if (error.code !== 'SANGOMA_AUTH' || attempt !== 0) throw error
        token = null; expiresAt = 0
      }
    }
    const page = data?.data?.fetchAllCdrs
    if (data?.errors?.length || !page || page.status !== true || !Array.isArray(page.cdrs)
        || !Number.isInteger(page.totalCount) || page.totalCount < 0)
      throw fail('SANGOMA_SCHEMA', 'PBX CDR response was incomplete or unsuccessful.')
    return page
  }

  // Vendor documentation describes after as the page/offset parameter. This
  // implementation uses an offset and fails closed on duplicates, unstable
  // total count, truncation, or lack of progress. Validate actual appliance
  // pagination semantics in staging before enabling any imports.
  async function fetchCdrs({startDate, endDate} = {}) {
    dateOnly(startDate); dateOnly(endDate)
    if (endDate < startDate || Date.parse(endDate) - Date.parse(startDate) > 31 * 86400000)
      throw fail('SANGOMA_RANGE', 'CDR request must cover at most 31 days.')
    const rows = [], ids = new Set()
    let expected
    for (let pageNo = 0; pageNo < maxPages; pageNo++) {
      const page = await readPage({ first: pageSize, after: rows.length, startDate, endDate })
      if (expected === undefined) expected = page.totalCount
      if (expected !== page.totalCount || page.cdrs.length > pageSize)
        throw fail('SANGOMA_PAGING', 'CDR page count changed; retry a closed date range.')
      for (const row of page.cdrs) {
        const key = rowKey(row)
        if (ids.has(key)) throw fail('SANGOMA_PAGING', 'PBX returned duplicate CDR legs; no partial import.')
        ids.add(key); rows.push(row)
      }
      if (rows.length === expected) return rows
      if (!page.cdrs.length || rows.length > expected)
        throw fail('SANGOMA_PAGING', 'Incomplete PBX CDR page; no partial import.')
    }
    throw fail('SANGOMA_PAGING', 'CDR page limit exceeded; reduce the date range.')
  }
  return Object.freeze({ fetchCdrs })
}

const departments = new Set(['family_law', 'personal_injury'])
const ext = v => String(v ?? '').trim()
const number = v => {
  let d = ext(v).replace(/[^\d]/g, '')
  if (d.length === 11 && d.startsWith('1')) d = d.slice(1)
  return d.length >= 10 && !/^0+$/.test(d) ? d : null
}
const disposition = r => ext(r.disposition).toUpperCase()
const isVoiceMail = r => /^voicemail$/i.test(ext(r.lastapp))
const validDepartment = d => departments.has(d) ? d : null

// This emits source evidence, not an authorization-ready recording. Do not use
// a caller's number, the shared inbound DID, or the forwarding number as
// department evidence. Route/context rules are configurable per appliance.
export function groupSangomaLegs(rows, {
  sharedDid, ringGroups = {}, mailboxes = {}, inboundContexts = ['from-pstn','from-trunk'],
  ringContexts = ['ext-group'], outboundContexts = ['from-internal'],
  outboundExtensions = {}, excludedNumbers = [],
} = {}) {
  const did = number(sharedDid)
  if (!did) throw fail('SANGOMA_CONFIG', 'A verified shared inbound number is required.')
  const excluded = new Set([did, ...excludedNumbers.map(number)].filter(Boolean))
  const grouped = new Map()
  for (const row of rows) {
    // Rows lacking a linked ID cannot safely be correlated across legs.
    const key = ext(row.linkedid)
    if (!key) throw fail('SANGOMA_SCHEMA', 'CDR missing linked call identity.')
    if (!grouped.has(key)) grouped.set(key, [])
    grouped.get(key).push(row)
  }
  return [...grouped].map(([linkedId, legs]) => {
    const inbound = legs.filter(r => number(r.did) === did && inboundContexts.includes(ext(r.dcontext)))
    const externalInbound = legs.some(r => number(r.did) === did)
    const possibleOutbound = externalInbound ? [] : legs.filter(r =>
      outboundContexts.includes(ext(r.dcontext)) && validDepartment(outboundExtensions[ext(r.src)]) &&
      number(r.dst) && !excluded.has(number(r.dst))
    )
    const direction = inbound.length ? 'inbound' : possibleOutbound.length ? 'outbound' : 'unknown'
    const evidence = new Set()
    const routes = new Set()
    const vm = legs.filter(isVoiceMail)
    for (const r of legs) {
      if (direction === 'inbound' && ringContexts.includes(ext(r.dcontext))) {
        const dept = validDepartment(ringGroups[ext(r.dst)])
        if (dept) { evidence.add(dept); routes.add(ext(r.dst)) }
      }
      if (direction === 'inbound' && isVoiceMail(r)) {
        const match = ext(r.dst).match(/^vmu?(\d+)$/i)
        const dept = match && validDepartment(mailboxes[match[1]])
        if (dept) evidence.add(dept)
      }
    }
    for (const r of possibleOutbound) evidence.add(outboundExtensions[ext(r.src)])
    const sourceNumbers = new Set((direction === 'inbound' ? inbound.map(r => number(r.src)) : possibleOutbound.map(r => number(r.dst))).filter(n => n && !excluded.has(n)))
    const department = evidence.size === 1 ? [...evidence][0] : null
    // A local/outside leg labeled ANSWERED may only be an IVR or mobile
    // voicemail. A voicemail application proves only that voicemail was
    // reached, not that a message exists. Fetch the actual message separately.
    const missed = vm.length > 0 || legs.some(r => routes.has(ext(r.dst)) && disposition(r) === 'NO ANSWER')
    const outcome = vm.length ? 'voicemail_reached' : missed ? 'no_answer' : 'unverified'
    return {
      linkedId, department, direction, outcome, missed,
      callerNumber: sourceNumbers.size === 1 ? [...sourceNumbers][0] : null,
      routeEvidence: [...routes].sort(),
      ivrSelection: null,
      recordingExists: legs.some(r => Boolean(ext(r.recordingfile))),
      legCount: legs.length,
      // Caller number is evidence, not identity; no file name or raw CDR
      // JSON can escape to a restricted dashboard through this evidence.
    }
  })
}
