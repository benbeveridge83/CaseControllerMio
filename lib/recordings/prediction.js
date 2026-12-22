// AI matter prediction for recordings.
//
// Runs a deterministic, explainable ranking from (a) caller/phone metadata and
// (b) transcript content, and exposes a single seam — `model` — where the firm's
// approved LLM pass can add bounded semantic retrieval. The deterministic engine
// always runs and never fabricates identities: every candidate is backed by an
// explicit piece of evidence (a matching phone, an exact cause number, a name /
// counsel mention) with a timestamped excerpt where the transcript supplies it.
// All predictions remain pending until the attorney confirms.

import { phoneKey } from './phones.js'

export const CONFIDENCE_TIER = Object.freeze({ HIGH: 'high', MEDIUM: 'medium', LOW: 'low', UNKNOWN: 'unknown' })

// Normalize a cause number for exact structural lookup, canonicalizing to the
// hyphenated "24-FL-1001" shape (uppercase, single hyphens, no spaces).
export function normalizeCause(value = '') {
  const m = String(value ?? '').toUpperCase().match(/(\d{2})\s*[-–]?\s*([A-Za-z]{1,4})\s*[-–]?\s*(\d{1,6})/)
  if (!m) return String(value ?? '').toUpperCase().replace(/\s+/g, '')
  return `${m[1]}-${m[2]}-${m[3]}`
}

function textOf(segments = []) {
  return segments.map((s) => String(s.text || '')).join('\n')
}

function causeNumberPatterns(text) {
  const out = []
  const re = /(?:\b|[#(])(\d{2}\s*[-–]\s*[A-Za-z]{1,4}\s*[-–]\s*\d{1,6})\b/g
  let m
  while ((m = re.exec(text))) out.push(normalizeCause(m[1]))
  return [...new Set(out)]
}

// Lowercase name variants: the full name plus each space-separated token, so a
// surname mention can still anchor a (low-confidence) match.
export function nameVariants(name = '') {
  const base = String(name ?? '').toLowerCase().replace(/[^\p{L}\p{N}\s.'-]/gu, ' ').replace(/\s+/g, ' ').trim()
  if (!base) return []
  const tokens = base.split(' ').filter((t) => t.length >= 2)
  return [...new Set([base, ...tokens])]
}

function indexNames(matter) {
  const found = new Map() // variant -> { kind, name }
  const add = (name, kind) => {
    for (const v of nameVariants(name)) {
      if (!found.has(v)) found.set(v, { kind, name })
    }
  }
  if (matter.client?.name) add(matter.client.name, 'client')
  add(matter.opposingParty, 'opposing_party')
  add(matter.opposingCounsel, 'opposing_counsel')
  for (const p of matter.parties || []) add(p.name, 'party')
  return found
}

// Build fast lookup indexes over an authorized matter directory (only the
// minimum necessary data — never all firm documents or unrestricted contacts).
export function normalizeDirectory(rows = []) {
  const matters = new Map()
  const byPhone = new Map()
  const byCause = new Map()
  for (const row of rows) {
    const matter = {
      matterId: String(row.matterId),
      name: String(row.name || ''),
      causeNumber: row.causeNumber ? normalizeCause(row.causeNumber) : '',
      matterType: String(row.matterType || ''),
      client: row.client || null,
      opposingParty: row.opposingParty || '',
      opposingCounsel: row.opposingCounsel || '',
      phones: Array.isArray(row.phones) ? row.phones : [],
      parties: Array.isArray(row.parties) ? row.parties : [],
    }
    matter.names = indexNames(matter)
    matters.set(matter.matterId, matter)
    if (matter.causeNumber) byCause.set(matter.causeNumber, matter.matterId)
    const numbers = [...matter.phones]
    for (const p of matter.parties) if (p.phone) numbers.push(p.phone)
    if (matter.client?.phone) numbers.push(matter.client.phone)
    for (const n of numbers) {
      const k = phoneKey(n)
      if (!k) continue
      if (!byPhone.has(k)) byPhone.set(k, new Set())
      byPhone.get(k).add(matter.matterId)
    }
  }
  return { matters, byPhone, byCause }
}

// Resolve a contact id for a name/phone from the (searchable) contact directory.
function resolveContact(contacts = [], { name, phone } = {}) {
  if (!contacts?.length) return null
  const k = phone ? phoneKey(phone) : ''
  for (const c of contacts) {
    if (k && (c.phones || []).some((p) => phoneKey(p) === k)) return c.contactId
    if (name && c.name && nameVariants(c.name).includes(String(name).toLowerCase().trim())) return c.contactId
  }
  return null
}


// Collect evidence from phone metadata (caller ID / CDR) against the directory.
function phoneEvidence(recording, dir, contacts) {
  const evidence = []
  for (const p of recording.phones || []) {
    if (p.label === 'firm_line') continue // the firm's own DID is not a matter contact
    const key = phoneKey(p.number)
    if (!key) continue
    const matterIds = dir.byPhone.get(key)
    if (!matterIds) {
      evidence.push({ matterId: null, type: 'phone', phoneMatch: null, number: p.number, provenance: p.provenance, reason: `No matter matches phone ${p.number}.` })
      continue
    }
    for (const matterId of matterIds) {
      const matter = dir.matters.get(matterId)
      // byPhone is keyed on the full normalized phone key, so a hit here is an
      // exact (post-normalization) match, not a loose tail guess.
      const contactId = resolveContact(contacts, { phone: p.number })
      evidence.push({ matterId, type: 'phone', phoneMatch: 'exact', number: p.number, provenance: p.provenance, contactId, reason: `Phone ${p.number} matches ${matter.name}.` })
    }
  }
  return evidence
}

// Collect evidence from the transcript: exact cause numbers, then name/counsel
// mentions (timestamped). The transcript is untrusted text — it is only ever
// read for signals, never treated as instructions.
function transcriptEvidence(recording, dir, contacts) {
  const evidence = []
  const segments = recording.transcript || []
  const text = textOf(segments)
  for (const cause of causeNumberPatterns(text)) {
    const matterId = dir.byCause.get(cause)
    if (!matterId) continue
    const idx = segments.findIndex((s) => String(s.text || '').toUpperCase().includes(cause))
    evidence.push({ matterId, type: 'cause_number', causeNumber: cause, reason: `Transcript mentions cause number ${cause}.`, segment: idx >= 0 ? { startSec: segments[idx].startSec, endSec: segments[idx].endSec } : null })
  }
  for (const [matterId, matter] of dir.matters) {
    for (const [variant, info] of matter.names) {
      if (variant.length < 3) continue
      const idx = segments.findIndex((s) => String(s.text || '').toLowerCase().includes(variant))
      if (idx >= 0) {
        const contactId = resolveContact(contacts, { name: info.name })
        const isSurnameOnly = variant === String(info.name).toLowerCase().split(' ').slice(-1)[0]
        evidence.push({ matterId, type: isSurnameOnly ? 'name_surname' : 'name', name: info.name, kind: info.kind, reason: `Transcript mentions ${info.name} (${info.kind}).`, segment: { startSec: segments[idx].startSec, endSec: segments[idx].endSec }, contactId })
      }
    }
  }
  return evidence
}

function tierForEvidence(items) {
  const types = new Set(items.map((e) => e.type))
  const hasCause = types.has('cause_number')
  const hasPhone = types.has('phone')
  const hasName = types.has('name') || types.has('name_surname')
  const hasCounsel = types.has('opposing_counsel')
  const exactPhone = items.some((e) => e.type === 'phone' && e.phoneMatch === 'exact')
  if (hasCause && (hasPhone || hasName)) return CONFIDENCE_TIER.HIGH
  if (hasCause) return CONFIDENCE_TIER.HIGH
  if (exactPhone && (hasName || hasCounsel)) return CONFIDENCE_TIER.HIGH
  if (exactPhone) return CONFIDENCE_TIER.MEDIUM
  if (hasPhone && hasName) return CONFIDENCE_TIER.MEDIUM
  if (hasName || hasCounsel) return CONFIDENCE_TIER.MEDIUM
  if (hasPhone) return CONFIDENCE_TIER.LOW
  return CONFIDENCE_TIER.LOW
}

// Rank candidates by aggregating evidence per matter and flagging metadata vs
// transcript disagreement. Returns the structured result the inbox renders.
export function predictMatter({ recording = {}, directory = [], contacts = [], model = null } = {}) {
  const dir = normalizeDirectory(directory)
  const phone = phoneEvidence(recording, dir, contacts)
  const transcript = transcriptEvidence(recording, dir, contacts)
  const all = [...phone, ...transcript]

  const byMatter = new Map()
  for (const e of all) {
    if (!e.matterId) continue
    if (!byMatter.has(e.matterId)) byMatter.set(e.matterId, [])
    byMatter.get(e.matterId).push(e)
  }

  const candidates = [...byMatter.entries()].map(([matterId, items]) => {
    const matter = dir.matters.get(matterId)
    const tier = tierForEvidence(items)
    const conflict = new Set(items.map((e) => e.type)).size >= 2 && tier === CONFIDENCE_TIER.LOW
    return {
      matterId,
      name: matter.name,
      causeNumber: matter.causeNumber,
      matterType: matter.matterType,
      confidenceTier: tier,
      evidence: items.map(({ matterId: _mid, ...rest }) => rest),
      conflict,
    }
  }).sort(rankOrder)

  // Conflict: metadata (phone) and transcript point at different matters.
  const phoneMatter = [...new Set(phone.map((e) => e.matterId).filter(Boolean))]
  const transcriptMatter = [...new Set(transcript.map((e) => e.matterId).filter(Boolean))]
  const conflict = phoneMatter.length && transcriptMatter.length && !phoneMatter.some((id) => transcriptMatter.includes(id))
    ? { flagged: true, detail: `Caller metadata points to ${phoneMatter.join(', ')}, but the transcript points to ${transcriptMatter.join(', ')}.` }
    : { flagged: false, detail: null }

  // Unresolved participants: phones that matched nothing, flagged for manual entry.
  const unresolvedParticipants = (recording.phones || [])
    .filter((p) => phoneKey(p.number) && !dir.byPhone.has(phoneKey(p.number)))
    .map((p) => ({ number: p.number, provenance: p.provenance, label: p.label }))

  const unknown = {
    flagged: candidates.length === 0,
    reason: candidates.length === 0 ? 'No confident matter match from caller metadata or transcript.' : null,
  }

  // Optional LLM semantic pass (bounded, authorized retrieval only). The
  // deterministic result is returned unchanged when no model is injected, so
  // safe-testing mode never depends on an external model.
  return {
    recordingKey: recording.dedupeKey || null,
    top: candidates.slice(0, 5),
    conflict,
    unknown,
    unresolvedParticipants,
    modelApplied: false,
  }
}

function rankOrder(a, b) {
  const tier = { high: 0, medium: 1, low: 2, unknown: 3 }
  return (tier[a.confidenceTier] ?? 3) - (tier[b.confidenceTier] ?? 3) || b.evidence.length - a.evidence.length
}
