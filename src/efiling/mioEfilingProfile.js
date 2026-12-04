// Matter E-Filing Profile (persistent per-matter defaults with firm-level base).
// Configure a matter's e-filing parameters once, then reuse them on every filing.
// Tyler identifiers stored here are REAL Tyler identifiers, never guessed values.
// This module is pure: it never reads the network, the browser, or Supabase.
import { autoFillEfilingDraft } from './mioEfilingAutoFill.js'

export const EFILING_PROFILE_SCHEMA_VERSION = 'efiling-profile-v1'
export const EFILING_FIRM_DEFAULTS_SCHEMA_VERSION = 'efiling-firm-defaults-v1'
export const EFILING_PROFILE_FILING_MODES = Object.freeze(['efile_only', 'efile_and_serve', 'eserve_only'])

const DOCUMENT_CLASSIFICATION_RULES = Object.freeze([
  { classification: 'amended_petition', keywords: ['amended petition', 'first amended', 'second amended', 'third amended'] },
  { classification: 'final_decree', keywords: ['final decree', 'decree of divorce', 'agreed final decree', 'divorce decree'] },
  { classification: 'proposed_order', keywords: ['proposed order', 'proposed decree', 'proposed temporary orders'] },
  { classification: 'counter_petition', keywords: ['counter petition', 'counterpetition', 'counter-petition'] },
  { classification: 'answer', keywords: ['original answer', 'general denial', 'answer', 'response'] },
  { classification: 'motion', keywords: ['motion', 'temporary orders', 'withdrawal', 'substitution', 'continuance'] },
  { classification: 'affidavit', keywords: ['affidavit', 'declaration', 'certificate of service', 'certificate of last known'] },
  { classification: 'notice', keywords: ['notice', 'setting', 'hearing', 'prove-up'] },
  { classification: 'exhibit', keywords: ['exhibit'] },
  { classification: 'order', keywords: ['order', 'judgment', 'ruling'] },
  { classification: 'petition', keywords: ['petition', 'original petition', 'suit affecting', 'sapcr', 'suit to modify'] },
  { classification: 'correspondence', keywords: ['letter', 'correspondence', 'cover letter'] },
])

export const EFILING_DOCUMENT_CLASSIFICATIONS = Object.freeze(
  DOCUMENT_CLASSIFICATION_RULES.map((rule) => rule.classification),
)

function text(value) {
  return String(value ?? '').trim()
}

function firstNonEmpty(...values) {
  for (const value of values) {
    const v = text(value)
    if (v) return v
  }
  return ''
}

export function normalizeServiceRecipients(recipients = []) {
  return (Array.isArray(recipients) ? recipients : [])
    .filter((r) => r && (text(r.serviceContactId) || text(r.tylerServiceContactId)))
    .map((r) => ({
      serviceContactId: text(r.serviceContactId || r.tylerServiceContactId),
      name: text(r.name || r.contactName),
      role: text(r.role || r.participantRole),
    }))
}
export function createEmptyMatterEfilingProfile(overrides = {}) {
  return {
    schemaVersion: EFILING_PROFILE_SCHEMA_VERSION,
    courtLocationId: '',
    courtName: '',
    county: '',
    causeNumber: '',
    caseCategoryCode: '',
    caseTypeCode: '',
    caseTrackingId: '',
    filingPartyParticipantId: '',
    filingPartyName: '',
    filingAttorneyParticipantId: '',
    filingAttorneyName: '',
    filingAttorneyBarNumber: '',
    filingMode: '',
    serviceRecipients: [],
    paymentAccountId: '',
    paymentAccountLabel: '',
    refreshedAt: '',
    ...overrides,
  }
}

export function createDefaultFirmEfilingDefaults(overrides = {}) {
  return {
    schemaVersion: EFILING_FIRM_DEFAULTS_SCHEMA_VERSION,
    jurisdictionState: 'TX',
    defaultFilingMode: 'efile_and_serve',
    filingPartyParticipantId: '',
    filingPartyName: '',
    filingAttorneyParticipantId: '',
    filingAttorneyName: '',
    filingAttorneyBarNumber: '',
    paymentAccountId: '',
    paymentAccountLabel: '',
    serviceRecipients: [],
    filingCodeMappings: [],
    ...overrides,
  }
}

export function normalizeFirmEfilingDefaults(defaults = {}) {
  const base = createDefaultFirmEfilingDefaults(defaults || {})
  base.serviceRecipients = normalizeServiceRecipients(base.serviceRecipients)
  base.filingCodeMappings = Array.isArray(base.filingCodeMappings) ? base.filingCodeMappings : []
  return base
}

export function normalizeMatterEfilingProfile(profile = {}) {
  const base = createEmptyMatterEfilingProfile(profile || {})
  base.serviceRecipients = normalizeServiceRecipients(base.serviceRecipients)
  return base
}

/**
 * Merge firm-level defaults with a matter's overrides. Matter values win; firm
 * values fill gaps. Returns a frozen, normalized profile.
 */
export function mergeEfilingProfile({ firmDefaults = {}, matterProfile = {} } = {}) {
  const firm = normalizeFirmEfilingDefaults(firmDefaults)
  const matter = normalizeMatterEfilingProfile(matterProfile)
  return Object.freeze({
    schemaVersion: EFILING_PROFILE_SCHEMA_VERSION,
    courtLocationId: firstNonEmpty(matter.courtLocationId),
    courtName: firstNonEmpty(matter.courtName),
    county: firstNonEmpty(matter.county),
    causeNumber: firstNonEmpty(matter.causeNumber),
    caseCategoryCode: firstNonEmpty(matter.caseCategoryCode),
    caseTypeCode: firstNonEmpty(matter.caseTypeCode),
    caseTrackingId: firstNonEmpty(matter.caseTrackingId),
    filingPartyParticipantId: firstNonEmpty(matter.filingPartyParticipantId, firm.filingPartyParticipantId),
    filingPartyName: firstNonEmpty(matter.filingPartyName, firm.filingPartyName),
    filingAttorneyParticipantId: firstNonEmpty(matter.filingAttorneyParticipantId, firm.filingAttorneyParticipantId),
    filingAttorneyName: firstNonEmpty(matter.filingAttorneyName, firm.filingAttorneyName),
    filingAttorneyBarNumber: firstNonEmpty(matter.filingAttorneyBarNumber, firm.filingAttorneyBarNumber),
    filingMode: firstNonEmpty(matter.filingMode, firm.defaultFilingMode),
    serviceRecipients: matter.serviceRecipients.length ? matter.serviceRecipients : firm.serviceRecipients,
    paymentAccountId: firstNonEmpty(matter.paymentAccountId, firm.paymentAccountId),
    paymentAccountLabel: firstNonEmpty(matter.paymentAccountLabel, firm.paymentAccountLabel),
    filingCodeMappings: firm.filingCodeMappings,
    refreshedAt: text(matter.refreshedAt),
    source: matter.courtLocationId || matter.caseTrackingId || matter.refreshedAt ? 'matter_profile' : 'firm_defaults',
  })
}
/**
 * Classify a document into a filing semantic type using its name/type, with an
 * explicit override for callers that already have a classification.
 */
export function classifyEfilingDocument({ documentName = '', documentType = '', classification = '' } = {}) {
  if (text(classification)) return text(classification).toLowerCase()
  const haystack = `${text(documentName)} ${text(documentType)}`.toLowerCase()
  for (const rule of DOCUMENT_CLASSIFICATION_RULES) {
    if (rule.keywords.some((keyword) => haystack.includes(keyword))) return rule.classification
  }
  return 'other'
}

/**
 * Pick the most specific filing code for a document. Scoring: court-specific
 * match, exact classification, partial classification, then matter type.
 */
export function determineFilingCode({ classification = '', matterType = '', courtLocationId = '', mappings = [] } = {}) {
  const list = Array.isArray(mappings) ? mappings : []
  const cls = text(classification).toLowerCase()
  const matter = text(matterType).toLowerCase()
  const court = text(courtLocationId)
  const scored = list
    .map((mapping) => {
      const mCourt = text(mapping.courtLocationId)
      const mClass = text(mapping.documentClassification || mapping.classification).toLowerCase()
      const mMatter = text(mapping.matterType || mapping.caseType).toLowerCase()
      let score = 0
      if (mCourt && court && mCourt === court) score += 4
      if (mClass && cls === mClass) score += 3
      else if (mClass && cls && cls.includes(mClass)) score += 2
      if (mMatter && matter && mMatter === matter) score += 1
      return { mapping, score }
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
  return scored[0]?.mapping || null
}

/** Map a merged profile back into draft field names to pre-populate a draft. */
export function profileToDraftOverrides(profile = {}) {
  return {
    courtLocationId: text(profile.courtLocationId),
    court: text(profile.courtName),
    county: text(profile.county),
    causeNumber: text(profile.causeNumber),
    caseCategory: text(profile.caseCategoryCode),
    caseType: text(profile.caseTypeCode),
    caseId: text(profile.caseTrackingId),
    filingPartyParticipantId: text(profile.filingPartyParticipantId),
    filingPartyName: text(profile.filingPartyName),
    filingAttorneyId: text(profile.filingAttorneyParticipantId),
    filingAttorneyName: text(profile.filingAttorneyName),
    filingAttorneyBarNumber: text(profile.filingAttorneyBarNumber),
    filingMode: text(profile.filingMode),
    paymentAccountId: text(profile.paymentAccountId),
    paymentAccountLabel: text(profile.paymentAccountLabel),
    serviceRecipients: (profile.serviceRecipients || []).map((recipient) => ({
      id: text(recipient.serviceContactId),
      serviceContactId: text(recipient.serviceContactId),
      name: text(recipient.name),
      role: text(recipient.role),
      selected: true,
    })),
    // Legacy display/validation field: real Tyler service contacts carry a
    // ServiceContactID, not an email. Empty email keeps validation accurate.
    serviceContacts: (profile.serviceRecipients || []).map((recipient) => ({
      id: text(recipient.serviceContactId),
      name: text(recipient.name),
      email: '',
      role: text(recipient.role),
      selected: true,
    })),
  }
}

/**
 * Build a matter-profile patch from the current draft so the user can "save as
 * matter defaults" once and reuse those values later.
 */
export function draftToMatterProfilePatch(draft = {}, existing = {}) {
  const patch = { ...(existing || {}) }
  const set = (key, value) => { const v = text(value); if (v) patch[key] = v }
  set('courtLocationId', draft.courtLocationId)
  set('courtName', draft.court)
  set('county', draft.county)
  set('causeNumber', draft.causeNumber)
  set('caseCategoryCode', draft.caseCategory)
  set('caseTypeCode', draft.caseType)
  set('caseTrackingId', draft.caseId)
  set('filingPartyParticipantId', draft.filingPartyParticipantId)
  set('filingPartyName', draft.filingPartyName)
  set('filingAttorneyParticipantId', draft.filingAttorneyId)
  set('filingAttorneyName', draft.filingAttorneyName)
  set('filingAttorneyBarNumber', draft.filingAttorneyBarNumber)
  set('filingMode', draft.filingMode)
  set('paymentAccountId', draft.paymentAccountId)
  set('paymentAccountLabel', draft.paymentAccountLabel)
  const recipients = draft.serviceRecipients && draft.serviceRecipients.length ? draft.serviceRecipients : draft.serviceContacts
  const normalized = normalizeServiceRecipients(recipients || [])
  if (normalized.length) patch.serviceRecipients = normalized
  patch.refreshedAt = new Date().toISOString()
  return patch
}
/**
 * Report only the fields that are missing, stale, or invalid for the chosen
 * filing mode. The review screen shows these exceptions instead of forcing the
 * user to re-enter the entire setup.
 */
export function efilingProfileExceptions({
  profile = {},
  filingMode = '',
  now = Date.now(),
  staleAfterMs = 30 * 24 * 60 * 60 * 1000,
} = {}) {
  const exceptions = []
  const missing = (field, label) => exceptions.push({
    field,
    severity: 'blocking',
    message: `${label} is not configured in the matter profile.`,
    fix: `Configure ${label} in the matter profile.`,
  })
  const placeholder = (field, label) => exceptions.push({
    field,
    severity: 'blocking',
    message: `${label} is a placeholder/mock value, not a real Tyler identifier.`,
    fix: `Resolve the real Tyler ${label} before filing.`,
  })
  const checkId = (field, label, value) => {
    if (!text(value)) missing(field, label)
    else if (isPlaceholderTylerIdentifier(value)) placeholder(field, label)
  }
  const mode = text(filingMode) || text(profile.filingMode)
  checkId('courtLocationId', 'Court location', profile.courtLocationId)
  checkId('caseTrackingId', 'Tyler case identifier', profile.caseTrackingId)
  if (!text(profile.filingPartyParticipantId) && !text(profile.filingPartyName)) {
    missing('filingPartyParticipantId', 'Filing party')
  } else if (text(profile.filingPartyParticipantId) && isPlaceholderTylerIdentifier(profile.filingPartyParticipantId)) {
    placeholder('filingPartyParticipantId', 'Filing party')
  }
  if (!text(profile.filingAttorneyParticipantId) && !text(profile.filingAttorneyName)) {
    missing('filingAttorneyParticipantId', 'Filing attorney')
  } else if (text(profile.filingAttorneyParticipantId) && isPlaceholderTylerIdentifier(profile.filingAttorneyParticipantId)) {
    placeholder('filingAttorneyParticipantId', 'Filing attorney')
  }
  checkId('paymentAccountId', 'Payment account', profile.paymentAccountId)
  if (mode === 'efile_and_serve' || mode === 'eserve_only') {
    const recipients = profile.serviceRecipients || []
    if (!recipients.length) missing('serviceRecipients', 'Service recipients')
    else if (recipients.some((r) => isPlaceholderTylerIdentifier(r.serviceContactId))) {
      placeholder('serviceRecipients', 'Service recipient')
    }
  }
  if (text(profile.refreshedAt)) {
    const refreshedMs = Date.parse(profile.refreshedAt)
    if (Number.isFinite(refreshedMs) && now - refreshedMs > staleAfterMs) {
      exceptions.push({
        field: 'refreshedAt',
        severity: 'warning',
        message: 'Profile lookups (service contacts, filing codes, fees) may be stale.',
        fix: 'Refresh the matter profile to re-validate lookups.',
      })
    }
  }
  return exceptions
}

/**
 * Prepare a complete filing from matter, document, filer, firm defaults and the
 * matter profile. Returns the pre-populated draft, the resolved profile, the
 * document classification, the resolved filing code (if any), and the exceptions
 * that still require attention.
 */
export function prepareEfilingFilingFromProfile({
  matter = {},
  document = null,
  filer = {},
  settings = {},
  firmDefaults = {},
  matterProfile = {},
} = {}) {
  const profile = mergeEfilingProfile({ firmDefaults, matterProfile })
  const draft = autoFillEfilingDraft({ matter, document, filer, settings })
  Object.assign(draft, profileToDraftOverrides(profile))
  const documentName = text(document?.file_name || document?.name || document?.fileName || draft.selectedDocumentName)
  const classification = classifyEfilingDocument({ documentName, documentType: document?.type || document?.mime_type || document?.contentType })
  const filingCode = determineFilingCode({
    classification,
    matterType: draft.caseType,
    courtLocationId: draft.courtLocationId,
    mappings: profile.filingCodeMappings,
  })
  if (filingCode) {
    draft.filingCode = text(filingCode.filingCode)
    draft.filingCodeId = text(filingCode.filingCodeId)
    if (text(filingCode.filingDescription)) draft.filingDescription = text(filingCode.filingDescription)
  }
  const exceptions = efilingProfileExceptions({ profile, filingMode: draft.filingMode })
  return Object.freeze({
    draft,
    profile,
    classification,
    filingCode: filingCode ? Object.freeze({ ...filingCode }) : null,
    exceptions: Object.freeze(exceptions.map((e) => Object.freeze({ ...e }))),
  })
}

// Placeholder identifiers are values produced by the mock provider (or test
// data). They must never be treated as real Tyler identifiers, and they must be
// surfaced rather than silently reused in a filing.
const MOCK_ID_PATTERN = /^(mock|demo|test)[-_:]|^(court-|fc-|svc-|acct-|case-mock|envelope-|filing-)/i

export function isPlaceholderTylerIdentifier(value) {
  return MOCK_ID_PATTERN.test(text(value))
}

/** Collect selectable parties for a matter so the filing party can be chosen. */
export function matterParties(matter = {}) {
  const parties = []
  const add = (id, name, role) => {
    const n = text(name)
    if (!n) return
    parties.push({ id: text(id) || `party-${parties.length + 1}`, name: n, role: text(role) })
  }
  add(matter.client_id || matter.clientId, matter.client_name || matter.clientName, 'client')
  add(matter.petitioner_id || matter.petitionerId, matter.petitioner_name || matter.petitionerName, 'petitioner')
  add(matter.respondent_id || matter.respondentId, matter.respondent_name || matter.respondentName, 'respondent')
  for (const p of (Array.isArray(matter.litigation_parties) ? matter.litigation_parties : [])) {
    add(p.id, p.name, p.role || p.party_type || 'party')
  }
  for (const p of (Array.isArray(matter.opposing_parties) ? matter.opposing_parties : [])) {
    add(p.id, p.name, 'opposing_party')
  }
  for (const p of (Array.isArray(matter.third_parties) ? matter.third_parties : [])) {
    add(p.id, p.name, 'third_party')
  }
  return parties
}

/** Build a firm-defaults patch from the current draft (Save as firm defaults). */
export function draftToFirmDefaultsPatch(draft = {}, existing = {}) {
  const patch = { ...(existing || {}) }
  const set = (key, value) => { const v = text(value); if (v) patch[key] = v }
  set('filingAttorneyParticipantId', draft.filingAttorneyId)
  set('filingAttorneyName', draft.filingAttorneyName)
  set('filingAttorneyBarNumber', draft.filingAttorneyBarNumber)
  set('filingPartyParticipantId', draft.filingPartyParticipantId)
  set('filingPartyName', draft.filingPartyName)
  set('defaultFilingMode', draft.filingMode)
  set('paymentAccountId', draft.paymentAccountId)
  set('paymentAccountLabel', draft.paymentAccountLabel)
  return patch
}



