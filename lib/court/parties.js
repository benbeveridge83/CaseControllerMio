// Pure litigation-party extraction + classification from court docket records.
// Output maps to Mio's Litigation Parties by Matter shape
// (matter.extra_info.litigation_parties): role, name, attorney_name, attorney_type,
// source. Requires review before overwriting existing party identities.

const ATTORNEY_TYPE_HINTS = {
  'guardian ad litem': 'Guardian ad Litem',
  'ad litem': 'Attorney ad Litem',
  'amicus': 'Amicus Attorney',
}

export function classifyAttorneyType(value = '') {
  const lower = String(value).toLowerCase()
  for (const [hint, type] of Object.entries(ATTORNEY_TYPE_HINTS)) {
    if (lower.includes(hint)) return type
  }
  return 'Party Attorney'
}

export function normalizeRole(role = '') {
  const lower = String(role).trim().toLowerCase()
  if (lower.includes('petitioner') && lower.includes('counter-respondent')) return 'Petitioner / Counter-Respondent'
  if (lower.includes('respondent') && lower.includes('counter-petitioner')) return 'Respondent / Counter-Petitioner'
  if (lower.includes('petitioner') && lower.includes('cross-respondent')) return 'Petitioner / Cross-Respondent'
  if (lower.includes('respondent') && lower.includes('cross-petitioner')) return 'Respondent / Cross-Petitioner'
  if (lower.includes('counter-petitioner')) return 'Respondent / Counter-Petitioner'
  if (lower.includes('cross-petitioner')) return 'Respondent / Cross-Petitioner'
  if (lower.includes('petitioner')) return 'Petitioner'
  if (lower.includes('respondent')) return 'Respondent'
  if (lower.includes('child') || lower.includes('minor')) return 'Children'
  if (lower.includes('intervenor')) return 'Intervenor'
  if (lower.includes('third-party')) return 'Third Party'
  return String(role).trim() || 'Other'
}

export function isNonpartyRole(value = '') {
  return /arbitrator|mediator|guardian ad litem|amicus|attorney ad litem/.test(String(value).toLowerCase())
}

export function extractLitigationParties(docketData = {}) {
  const parties = Array.isArray(docketData.parties) ? docketData.parties : []
  const attorneys = Array.isArray(docketData.attorneys) ? docketData.attorneys : []
  const conflicts = []
  const uncertain = []
  const rows = []
  const seenNames = new Set()

  const attorneysFor = new Map()
  for (const attorney of attorneys) {
    const forName = String(attorney.for || attorney.represented || '').trim()
    if (!forName) { uncertain.push(`Attorney "${attorney.name}" has no associated party.`); continue }
    if (!attorneysFor.has(forName)) attorneysFor.set(forName, [])
    attorneysFor.get(forName).push(attorney)
  }

  for (const party of parties) {
    const name = String(party.name || '').trim()
    const role = normalizeRole(party.role || party.type)
    if (!name) { uncertain.push(`A party with role "${role}" has no name.`); continue }
    const key = name.toLowerCase()
    if (seenNames.has(key)) { conflicts.push(`Duplicate party name "${name}" appears more than once.`); continue }
    seenNames.add(key)

    const partyAttorneys = attorneysFor.get(name) || []
    if (partyAttorneys.length > 1) conflicts.push(`Party "${name}" has multiple attorneys of record.`)

    const extraRoles = (Array.isArray(party.roles) ? party.roles : []).map(normalizeRole).filter((r) => r && r !== role)

    rows.push({
      role,
      name,
      extraRoles,
      attorney_name: partyAttorneys[0]?.name || '',
      attorney_type: partyAttorneys[0] ? classifyAttorneyType(partyAttorneys[0].type || partyAttorneys[0].capacity) : '',
      attorney_firm: partyAttorneys[0]?.firm || '',
      attorney_email: partyAttorneys[0]?.email || '',
      source: 'court',
      status: party.status || '',
      citations: Array.isArray(party.citations) ? party.citations : [],
    })
  }

  for (const attorney of attorneys) {
    const forName = String(attorney.for || '').trim()
    if (forName) continue
    const type = classifyAttorneyType(attorney.type || attorney.capacity)
    if (isNonpartyRole(type) || attorney.nonparty) {
      rows.push({ role: type, name: attorney.name || '', extraRoles: [], attorney_name: '', attorney_type: type, attorney_firm: '', attorney_email: '', source: 'appointment', status: '', citations: [], nonparty: true })
    }
  }

  return { parties: rows, conflicts, uncertain }
}
