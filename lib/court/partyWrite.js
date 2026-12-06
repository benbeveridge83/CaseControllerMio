// Review-gated write path for Litigation Parties by Matter. Extraction (parties.js)
// produces a proposal; nothing is applied until the user approves it. Multiple
// procedural roles and attorney changes are surfaced for review, never auto-applied.

export function proposePartyChanges(extracted = [], existing = []) {
  const existingByName = new Map()
  for (const party of existing) {
    const name = String(party.name || '').trim().toLowerCase()
    if (name) existingByName.set(name, party)
  }
  const additions = []
  const updates = []
  const conflicts = []
  for (const row of extracted) {
    const name = String(row.name || '').trim()
    if (!name) continue
    const current = existingByName.get(name.toLowerCase())
    if (!current) { additions.push(row); continue }
    const roleChanged = Boolean(row.role && current.role && String(current.role).trim().toLowerCase() !== String(row.role).trim().toLowerCase())
    const attorneyChanged = Boolean(row.attorney_name && current.attorney_name && String(current.attorney_name).trim().toLowerCase() !== String(row.attorney_name).trim().toLowerCase())
    if (roleChanged || attorneyChanged) {
      updates.push({ existing: current, proposed: row, roleChanged, attorneyChanged })
    } else {
      conflicts.push({ name, reason: 'Matches an existing party with no changes.' })
    }
  }
  return { additions, updates, conflicts }
}

export function applyApprovedChanges(existing = [], { additions = [], updates = [] } = {}) {
  const next = existing.map((party) => ({ ...party }))
  for (const update of updates) {
    const name = String(update.existing?.name || '').trim().toLowerCase()
    const index = next.findIndex((p) => String(p.name || '').trim().toLowerCase() === name)
    if (index === -1) continue
    next[index] = { ...next[index], ...update.proposed, name: next[index].name || update.proposed.name }
  }
  for (const addition of additions) next.push({ ...addition })
  return next
}
