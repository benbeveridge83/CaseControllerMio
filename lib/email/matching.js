// Matter and contact matching for the email dashboard.
//
// Matches the addresses on a message (from / to / cc) against the matters Ben
// already has in Mio, using client emails and opposing-party/counsel emails.
// Pure and dependency-free so it can run in the browser and in unit tests.

export function normalizeEmail(value) {
  return String(value == null ? '' : value).trim().toLowerCase()
}

export function emailAddressOf(value) {
  // Accept a plain address string or a Graph-style { emailAddress: { address } }.
  if (value && typeof value === 'object') {
    const nested = value.emailAddress || value
    return normalizeEmail(nested?.address || nested?.email || '')
  }
  return normalizeEmail(value)
}

export function addressesOfRecipients(recipients = []) {
  return (Array.isArray(recipients) ? recipients : []).map(emailAddressOf).filter(Boolean)
}

export function messageAddresses(message = {}) {
  const from = message.from?.emailAddress?.address || message.from?.address || message.from
  const to = addressesOfRecipients(message.toRecipients || message.to)
  const cc = addressesOfRecipients(message.ccRecipients || message.cc)
  return {
    from: normalizeEmail(from),
    to,
    cc,
    all: [...new Set([normalizeEmail(from), ...to, ...cc].filter(Boolean))],
  }
}

export function matterContactEmails(matter = {}, attorneyDirectory = []) {
  const emails = []
  const client = Array.isArray(matter.clients) ? matter.clients[0] : matter.clients
  if (client?.email) {
    emails.push({
      email: normalizeEmail(client.email),
      kind: 'client',
      name: [client.first_name, client.last_name].filter(Boolean).join(' ') || client.email,
    })
  }
  if (matter.opposing_counsel_email || matter.opposing_counsel) emails.push({ email: normalizeEmail(matter.opposing_counsel_email), kind: 'opposing_counsel', name: matter.opposing_counsel || matter.opposing_counsel_email })
  const extra = matter.extra_info || matter.extraInfo || matter.matter_extra_info || {}
  for (const party of extra.opposing_parties || []) {
    if (party?.email) emails.push({ email: normalizeEmail(party.email), kind: 'opposing_party', name: party.name || party.email })
    if (party?.counsel?.email || party?.counsel?.name) emails.push({ email: normalizeEmail(party.counsel.email), kind: 'opposing_counsel', name: party.counsel.name || party.counsel.email })
  }
  for (const party of extra.litigation_parties || []) {
    if (party.source === 'client' && party.email) emails.push({ email: normalizeEmail(party.email), kind: 'client', name: party.name || party.email })
    if (party.source !== 'opposing') continue
    if (party.email) emails.push({ email: normalizeEmail(party.email), kind: 'opposing_party', name: party.name || party.email })
    const directory = attorneyDirectory.find(a => String(a.id) === String(party.attorney_directory_id || party.attorney_id || '')) || {}
    const email = party.attorney_email || party.counsel?.email || directory.email || ''
    const name = party.attorney_name || party.counsel?.name || directory.name || email
    if (email || name) emails.push({ email: normalizeEmail(email), kind: 'opposing_counsel', name })
  }
  for (const person of extra.email_people || []) {
    const email = normalizeEmail(person.email), kind = person.kind || 'person'
    if (email && !emails.some(contact => contact.email === email && contact.kind === kind)) emails.push({email,kind,name:person.name || email})
  }
  return emails
}

export function matterDisplayName(matter = {}) {
  return (
    matter.name ||
    matter.matter_name ||
    matter.case_name ||
    (matter.clients ? `${matter.clients.first_name || ''} ${matter.clients.last_name || ''}`.trim() : '') ||
    'Matter'
  )
}

export function clientFor(matter = {}) {
  return (Array.isArray(matter.clients) ? matter.clients[0] : matter.clients) || {}
}
function plain(value) { return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/<[^>]*>/g, ' ').replace(/&(?:nbsp|amp|lt|gt|quot|#\d+);/gi, ' ').replace(/[^a-z0-9]+/g, ' ').trim() }
function firmAddress(value) { return /@beveridgelawfirm\.com$/i.test(String(value || '').trim()) }
function addressOnly(value) { const text = emailAddressOf(value); return text.match(/<([^<>]+@[^<>]+)>/)?.[1]?.trim() || text }
function phrase(text, value) { const target = plain(value); return target.length >= 3 && (` ${text} `).includes(` ${target} `) }
export function isOpenEmailMatter(matter = {}) {
  const client = clientFor(matter)
  const statuses = [matter.case_status, matter.status, matter.client_status, client.status, client.client_status].filter(Boolean).join(' ')
  const phase = String(matter.matter_status || '')
  const name = plain([client.first_name, client.last_name].filter(Boolean).join(' ') || matter.client_name)
  if (matter.is_active === false || client.is_active === false || matter.is_closed === true || client.is_closed === true) return false
  if (/\b(closed|inactive|archived|dismissed|disposed|former client)\b/i.test(statuses) || /^(closed|inactive|archived|dismissed|disposed)(?:\b|$)/i.test(phase)) return false
  if (/^(ben(?:jamin)? beveridge|law firm|beveridge law firm(?: pllc)?)$/.test(name) || matter.is_test === true) return false
  return true
}
export function buildMatterIndex(matters = [], attorneyDirectory = []) {
  const index = new Map()
  index.matters = matters.filter(isOpenEmailMatter)
  index.signals = index.matters.map(matter => {
    const client = clientFor(matter), extra = matter.extra_info || matter.extraInfo || matter.matter_extra_info || {}
    const contacts = matterContactEmails(matter, attorneyDirectory).filter(c => !firmAddress(c.email))
    for (const contact of contacts) {
      const email = addressOnly(contact.email)
      if (!email) continue
      if (!index.has(email)) index.set(email, [])
      index.get(email).push({ matter, kind: contact.kind, name: contact.name })
    }
    const names = [...new Set([client.last_name, ...(Array.isArray(extra.client_aliases) ? extra.client_aliases : []), ...(Array.isArray(matter.client_aliases) ? matter.client_aliases : [])].filter(n => typeof n === 'string' && n.length >= 3))]
    return { matter, client, contacts, names, cause: String(matter.cause_number || extra.cause_number || '').replace(/[^a-z0-9]/gi, '').toLowerCase() }
  })
  return index
}
function causeIn(text, cause) {
  if (cause.length < 5 || !/\d/.test(cause)) return false
  return new RegExp(`(?:^|[^a-z0-9])${[...cause].join('[\\s.\\/\\-–—]*')}(?![a-z0-9])`, 'i').test(text)
}
function surnameVariants(name) {
  const value = plain(name)
  return [...new Set([value, value.replace(/h$/, ''), value.replace(/(.)\1+/g, '$1'), value.replace(/h$/, '').replace(/(.)\1+/g, '$1')])].filter(n => n.length >= 3)
}
export function matchMessageToMatters(message = {}, matters = [], index = null) {
  const idx = index || buildMatterIndex(matters)
  const subjectRaw = String(message.subject || ''), bodyRaw = [message.matchingText, typeof message.body === 'string' ? message.body : message.body?.content, message.bodyPreview].filter(Boolean).join(' ')
  const subject = plain(subjectRaw), body = plain(bodyRaw), from = addressOnly(message.from), addresses = new Set(messageAddresses(message).all.map(addressOnly).filter(a => !firmAddress(a)))
  const ranked = []
  for (const signal of idx.signals || buildMatterIndex(matters).signals) {
    const { matter, client, contacts, names, cause } = signal
    let score = 0, reason = '', subjectCause = false, bodyCause = false
    const kinds = new Set(), contactNames = new Set()
    const offer = (value, why) => { if (value > score) { score = value; reason = why } }
    if (causeIn(subjectRaw, cause)) { subjectCause = true; offer(180, 'Cause number in subject') }
    if (causeIn(bodyRaw, cause)) { bodyCause = true; offer(155, 'Cause number in email content') }
    const fullName = [client.first_name, client.last_name].filter(Boolean).join(' ') || matter.client_name || ''
    if (fullName && phrase(subject, fullName)) offer(140, 'Client name in subject')
    if (fullName && phrase(body, fullName)) offer(115, 'Client name in email content')
    // Recognize minor first-name vowel variations only next to the exact surname.
    const first = plain(client.first_name), last = plain(client.last_name), words = subject.split(' ')
    const nameVariant = tokens => first.length >= 4 && last.length >= 3 && tokens.some((w, i) => w === last && tokens[i - 1]?.replace(/[aeiou]/g, '') === first.replace(/[aeiou]/g, ''))
    if (nameVariant(words)) offer(130, 'Client name spelling variant in subject')
    if (nameVariant(body.split(' '))) offer(110, 'Client name spelling variant in email content')
    for (const name of names) for (const alias of surnameVariants(name)) {
      if (phrase(subject, alias)) offer(alias === plain(name) ? 110 : 105, 'Client surname in subject')
      if (alias.length >= 4 && phrase(body, alias)) offer(alias === plain(name) ? 85 : 80, 'Client surname in email content')
    }
    for (const contact of contacts) {
      if (addresses.has(addressOnly(contact.email))) {
        kinds.add(contact.kind); if (contact.name) contactNames.add(contact.name)
        const sender = from === addressOnly(contact.email)
        offer(contact.kind === 'client' ? (sender ? 120 : 95) : contact.kind === 'opposing_party' ? 75 : 60, sender ? 'Sender linked to matter' : 'Recipient linked to matter')
      }
      if (contact.kind === 'opposing_counsel' && plain(contact.name).split(' ').length >= 2) {
        if (phrase(subject, contact.name)) offer(90, 'Opposing counsel name in subject')
        if (phrase(body, contact.name)) offer(65, 'Opposing counsel name in email content')
      }
    }
    if (matter.opposing_counsel && phrase(subject, matter.opposing_counsel)) offer(90, 'Opposing counsel name in subject')
    if (matter.opposing_counsel && phrase(body, matter.opposing_counsel)) offer(65, 'Opposing counsel name in email content')
    if (score) ranked.push({ matterId: String(matter.id ?? matter.matter_id ?? ''), matterName: matterDisplayName(matter), clientId: String(matter.client_id || client.id || ''), clientName: fullName, causeNumber: matter.cause_number || '', matchedEmail: contacts.find(c => addresses.has(addressOnly(c.email)))?.email || '', contactNames: [...contactNames], isClient: kinds.has('client'), isOpposing: kinds.has('opposing_counsel') || kinds.has('opposing_party'), score, matchReason: reason, subjectCause, bodyCause })
  }
  const pool = ranked.some(r => r.subjectCause) ? ranked.filter(r => r.subjectCause) : ranked.some(r => r.bodyCause) ? ranked.filter(r => r.bodyCause) : ranked
  if (!pool.length) return []
  const best = Math.max(...pool.map(r => r.score)), winners = pool.filter(r => r.score === best)
  const clients = new Set(winners.map(r => r.clientId || plain(r.clientName) || r.matterId))
  // Shared counsel alone, or an ambiguous surname, is not a matter assignment.
  if (winners.length > 1 && clients.size > 1 && !winners.every(r => r.subjectCause || r.bodyCause)) return []
  return winners.sort((a, b) => a.clientName.localeCompare(b.clientName) || a.matterName.localeCompare(b.matterName))
}

export function unmatchedEmailGroup(message = {}) {
  const text = `${message.subject || ''} ${message.from || ''} ${message.bodyPreview || ''}`
  if (/personal auto|home insurance|christmas card|cash app|siriusxm/i.test(text)) return { key: '__personal__', name: 'Personal email', clientName: 'Ben Beveridge' }
  if (/law firm|efsp|tylertech|sangoma|subscription|law360|lexisnexis|invoice|microsoft|dropbox|CLE\b/i.test(text)) return { key: '__firm__', name: 'Firm business — no matter matched', clientName: 'Law Firm' }
  return { key: '__unassigned__', name: 'No open matter matched', clientName: 'Unassigned' }
}

// Sender tabs use From only; recipient/CC matches establish matter context but
// must never turn a firm's sent message into an email from a client/counsel.
export function senderRolesForMessage(message = {}, index = new Map()) {
  const from = emailAddressOf(message.from)
  const address = from.match(/<([^<>]+@[^<>]+)>/)?.[1]?.trim() || from
  if (address.endsWith('@beveridgelawfirm.com')) return { isClient: false, isOpposingCounsel: false }
  const hits = index.get(address) || []
  return { isClient: hits.some(hit => hit.kind === 'client'), isOpposingCounsel: hits.some(hit => hit.kind === 'opposing_counsel') }
}
