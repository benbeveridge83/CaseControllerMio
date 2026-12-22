// Case Controller Mio — Litigation Party cell display + editor helpers.
// Pure, deterministic logic shared by the Litigation Parties by Matter table and the
// inline party editor. No React, DOM, storage, or network access, so it is directly
// testable with node --test. All new fields default to safe, backward-compatible
// values so historical parties (which predate these fields) remain valid.

export const FAMILY_ROLE_OPTIONS = ['Mom', 'Dad', 'Husband', 'Wife']

export const REPRESENTATION_STATUS_OPTIONS = [
  { value: 'not_recorded', label: 'Attorney not recorded' },
  { value: 'represented', label: 'Represented by attorney' },
  { value: 'pro_se', label: 'Pro se' }
]

export const REPRESENTATION_STATUSES = REPRESENTATION_STATUS_OPTIONS.map((option) => option.value)

// Special counsel appointment types get gold stars + an explicit label and are kept
// distinct from a party's ordinary attorney (gavel) and from the blue verification star.
export const SPECIAL_COUNSEL_TYPES = ['Attorney ad Litem', 'Amicus Attorney', 'Guardian ad Litem']

export const PLEADING_FAMILY_LABELS = {
  petition: 'Petition',
  counterpetition: 'Counterpetition',
  answer: 'Answer'
}

const ORDINAL = { 2: 'Second', 3: 'Third', 4: 'Fourth', 5: 'Fifth', 6: 'Sixth', 7: 'Seventh', 8: 'Eighth', 9: 'Ninth', 10: 'Tenth' }
function ordinal(n) { return ORDINAL[n] || `${n}th` }

// ---------------------------------------------------------------------------
// Family roles
// ---------------------------------------------------------------------------

export function familyRolesFor(party = {}) {
  const roles = Array.isArray(party?.family_roles) ? party.family_roles : []
  return FAMILY_ROLE_OPTIONS.filter((role) => roles.includes(role))
}

export function familyRoleLabel(party = {}) {
  return familyRolesFor(party).map((role) => role.toUpperCase()).join(' · ')
}

// ---------------------------------------------------------------------------
// Representation
// ---------------------------------------------------------------------------

export function isSpecialCounselType(value = '') {
  return SPECIAL_COUNSEL_TYPES.includes(String(value || ''))
}

export function isSpecialCounsel(party = {}) {
  return isSpecialCounselType(party?.attorney_type)
}

function hasAttorney(party = {}) {
  return Boolean(party?.attorney_name || party?.attorney_email || party?.attorney_directory_id)
}

// Pro se is an explicit designation and always wins over a lingering attorney field;
// an absent attorney is never auto-labelled pro se. Historical parties with an
// attorney but no representation_status still show their attorney (backward compat).
export function representationFor(party = {}) {
  const status = REPRESENTATION_STATUSES.includes(party?.representation_status)
    ? party.representation_status
    : 'not_recorded'
  if (status === 'pro_se') return { status, kind: 'pro_se', label: 'PRO SE' }
  if (hasAttorney(party)) {
    if (isSpecialCounsel(party)) return { status, kind: 'special', label: party.attorney_type || 'Special counsel' }
    return { status, kind: 'attorney', label: 'Attorney' }
  }
  return { status, kind: 'unknown', label: 'Attorney not recorded' }
}

// ---------------------------------------------------------------------------
// Attorney directory search + display (Last Name, First Name)
// ---------------------------------------------------------------------------

function nameParts(name = '') {
  return String(name || '').trim().replace(/\s+/g, ' ').split(' ').filter(Boolean)
}

export function attorneyDisplayName(name = '') {
  const parts = nameParts(name)
  if (!parts.length) return ''
  if (parts.length === 1) return parts[0]
  const first = parts.slice(0, -1).join(' ')
  const last = parts[parts.length - 1]
  return `${last}, ${first}`
}

export function attorneySortKey(name = '') {
  const parts = nameParts(name)
  if (!parts.length) return ''
  if (parts.length === 1) return parts[0].toLowerCase()
  const last = parts[parts.length - 1].toLowerCase()
  const first = parts.slice(0, -1).join(' ').toLowerCase()
  return `${last} ${first}`
}

const normalizeForMatch = (value = '') => String(value || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()

export function sortAttorneyDirectoryByName(list = []) {
  return (Array.isArray(list) ? list : []).slice().sort((a, b) => {
    const ka = attorneySortKey(a?.name || '')
    const kb = attorneySortKey(b?.name || '')
    return ka.localeCompare(kb) || String(a?.id || '').localeCompare(String(b?.id || ''))
  })
}

// Matches partial first or last name as the user types; tolerates case and punctuation.
// Identical names remain distinct rows, each with its own stable id, so selecting one
// never silently links the wrong person.
export function filterAttorneyDirectory(query = '', list = []) {
  const terms = normalizeForMatch(query).split(' ').filter(Boolean)
  const rows = sortAttorneyDirectoryByName(list)
  if (!terms.length) return rows
  return rows.filter((item) => {
    const name = normalizeForMatch(item?.name || '')
    const display = normalizeForMatch(attorneyDisplayName(item?.name || ''))
    return terms.every((term) => name.includes(term) || display.includes(term))
  })
}

// ---------------------------------------------------------------------------
// Verification (affirmative user review, not an AI confidence score)
// ---------------------------------------------------------------------------

export function partyVerification(party = {}) {
  const v = party?.verification && typeof party.verification === 'object' ? party.verification : {}
  return {
    verified: Boolean(v.verified),
    verified_at: v.verified_at || '',
    verified_by: v.verified_by || ''
  }
}

// Fields whose change must invalidate a prior confirmation so a stale review can never
// be mistaken for a current one. Linked pleadings are included: the confirmation covers
// the whole displayed cell, and a changed filing set is a substantive change. The
// verification object itself is intentionally absent (toggling it must not self-reset).
export const SUBSTANTIVE_PARTY_FIELDS = [
  'name', 'email', 'role', 'family_roles', 'is_client', 'source',
  'representation_status', 'attorney_name', 'attorney_email', 'attorney_firm',
  'attorney_phone', 'attorney_directory_id', 'attorney_type',
  'associated_pleadings', 'represented_ids'
]

function deepEqual(a, b) {
  if (a === b) return true
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false
    return a.every((value, index) => deepEqual(value, b[index]))
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const keysA = Object.keys(a).sort()
    const keysB = Object.keys(b).sort()
    if (keysA.length !== keysB.length) return false
    return keysA.every((key, index) => key === keysB[index] && deepEqual(a[key], b[key]))
  }
  return false
}

// Returns the patch unchanged unless it changes a substantive field of a currently
// verified party, in which case the verification is reset to unverified. Used by the
// central write path so the reset applies to every edit route, not a single button.
export function resetVerificationForSubstantiveChange(prev = {}, patch = {}) {
  if (!patch || typeof patch !== 'object') return patch
  if (patch.verification !== undefined) return patch
  const changed = SUBSTANTIVE_PARTY_FIELDS.some((field) => {
    if (!(field in patch)) return false
    return !deepEqual(prev?.[field], patch[field])
  })
  if (!changed) return patch
  if (!partyVerification(prev).verified) return patch
  return { ...patch, verification: { verified: false, verified_at: '', verified_by: '' } }
}

// ---------------------------------------------------------------------------
// Pleading linkage (uses the existing associated_pleadings slots as source of truth;
// supports original + first/second/… amended versions within each pleading family)
// ---------------------------------------------------------------------------

function pleadingVersionForKey(key = '') {
  const match = /^(amended_)?(petition|counterpetition|answer)(?:_(\d+))?$/.exec(String(key || ''))
  if (!match) return null
  const family = match[2]
  const amended = match[1] === 'amended_'
  const version = match[3] ? Number(match[3]) : (amended ? 1 : 0)
  return { family, version }
}

export function pleadingVersionLabel(family, version) {
  const base = PLEADING_FAMILY_LABELS[family] || family
  if (version === 0) return base
  if (version === 1) return `Amended ${base}`
  return `${ordinal(version)} Amended ${base}`
}

// Groups a party's associated_pleadings into ordered families (petition, counterpetition,
// answer). Each family returns its history sorted oldest→newest with `primary` = the
// latest version. Uses explicit version metadata from slot keys, never array order.
export function pleadingFamilies(associatedPleadings = {}) {
  const source = associatedPleadings && typeof associatedPleadings === 'object' ? associatedPleadings : {}
  const grouped = { petition: [], counterpetition: [], answer: [] }
  for (const [key, filing] of Object.entries(source)) {
    const meta = pleadingVersionForKey(key)
    if (!meta) continue
    if (!filing || typeof filing !== 'object') continue
    if (!filing.name && !filing.webUrl && !filing.driveItemId) continue
    grouped[meta.family].push({ slotKey: key, family: meta.family, version: meta.version, filing })
  }
  return ['petition', 'counterpetition', 'answer']
    .map((family) => {
      const entries = grouped[family].sort((a, b) => a.version - b.version)
      return {
        family,
        label: PLEADING_FAMILY_LABELS[family],
        entries,
        primary: entries.length ? entries[entries.length - 1] : null
      }
    })
    .filter((family) => family.entries.length > 0)
}

// A slot is "empty" when it carries no party substance and is not an appointment or a
// provisional filer. These render as a neutral Add Party cell, never a fake party.
export function isBlankPartyCell(party = {}, { isAppointment = false, isFilingFiler = false, isDerived = false } = {}) {
  if (isAppointment || isFilingFiler || isDerived) return false
  return !(party?.name || party?.role || party?.email || party?.attorney_name || party?.attorney_email || party?.attorney_type)
}
