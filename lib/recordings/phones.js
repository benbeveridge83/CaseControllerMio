// Phone number normalization + comparison for recording ↔ contact matching.
//
// Caller ID is treated as evidence, not proof of identity. We compare numbers
// on a normalized key that tolerates formatting differences and a leading
// country code (US/CA +1), but we never guess a person from a bare number.

// Strip everything non-numeric; normalize a leading +1 / 1 country code to a
// consistent 10-digit (or 11-digit, when a non-+1 country code is present) key.
export function phoneKey(value = '') {
  let digits = String(value ?? '').replace(/[^\d]/g, '')
  if (!digits) return ''
  if (digits.length === 11 && digits[0] === '1') digits = digits.slice(1)
  if (digits.startsWith('1') && digits.length > 10) digits = digits.slice(1)
  return digits.length >= 10 ? digits : digits
}

// The comparable tail (last 10 digits) used when one side is missing a country
// code. This is the loosest safe comparison and never treats a short number as
// a match.
export function phoneTail(value = '') {
  const key = phoneKey(value)
  return key.length >= 10 ? key.slice(-10) : ''
}

export function phonesMatch(a = '', b = '') {
  const ka = phoneKey(a)
  const kb = phoneKey(b)
  if (!ka || !kb) return false
  if (ka === kb) return true
  const ta = phoneTail(ka)
  const tb = phoneTail(kb)
  return ta.length >= 10 && tb.length >= 10 && ta === tb
}

// Exact (same full key) vs normalized (same 10-digit tail) match, for evidence
// provenance labeling. Returns null when neither matches.
export function comparePhones(a = '', b = '') {
  const ka = phoneKey(a)
  const kb = phoneKey(b)
  if (!ka || !kb) return null
  if (ka === kb) return 'exact'
  const ta = phoneTail(ka)
  const tb = phoneTail(kb)
  if (ta.length >= 10 && tb.length >= 10 && ta === tb) return 'normalized'
  return null
}

// A displayable, redacted number for diagnostics/logging (never a secret).
export function redactPhone(value = '') {
  const tail = phoneTail(value)
  if (!tail) return 'Unknown'
  return `(•••) •••-${tail.slice(-4)}`
}
