// Filing dedupe + metadata for the Court Records Agent. Pure and testable.

export function filingKey(entry = {}) {
  return String(entry.documentKey || entry.key || `${entry.title || ''}:${entry.date || ''}`).trim()
}

export function dedupeFilings(retrieved = [], existing = []) {
  const seen = new Set()
  for (const filing of existing) {
    const key = filingKey(filing).toLowerCase()
    if (key) seen.add(key)
  }
  const fresh = []
  const duplicates = []
  for (const entry of retrieved) {
    const key = filingKey(entry).toLowerCase()
    if (seen.has(key)) duplicates.push(entry)
    else { seen.add(key); fresh.push(entry) }
  }
  return { fresh, duplicates }
}

export function filingMeta(entry = {}, { county = '', causeNumber = '', matterId = '' } = {}) {
  return {
    title: String(entry.title || ''),
    date: String(entry.date || ''),
    documentKey: String(entry.documentKey || ''),
    county,
    causeNumber,
    matterId,
    source: entry.source || 'court',
    retrievedAt: new Date().toISOString(),
  }
}
