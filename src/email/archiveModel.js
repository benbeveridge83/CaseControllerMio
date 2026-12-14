export const ARCHIVE_BUCKET = 'mio-email-archives'
export async function digest(value) {
  const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(n => n.toString(16).padStart(2,'0')).join('')
}
export function safeName(value, limit = 65) {
  return String(value || 'Untitled').normalize('NFC').replace(/[\x00-\x1f"*:<>?\/\\|#%]/g,' ').replace(/\s+/g,' ').trim().replace(/[. ]+$/,'').slice(0,limit).replace(/[. ]+$/,'') || 'Untitled'
}
export const chainSubject = value => String(value || '(no subject)').replace(/^(?:(?:re|fw|fwd)\s*:\s*)+/ig,'').trim()
export function matterRootFromEfile(value) {
  let path = String(value || '').replace(/\\/g,'/').trim()
  const marker = path.toLowerCase().indexOf('/all matters/')
  if (marker >= 0) path = path.slice(marker+1)
  if (/^[a-z]:|^https?:|^\[|\.\./i.test(path)) return ''
  const parts = path.replace(/^\/+|\/+$/g,'').split('/')
  if (!/^e[- ]?file(?:d|s)?$/i.test(parts.at(-1) || '')) return ''
  parts.pop(); return parts.join('/')
}
export function validatedRoot(value) {
  const path = String(value || '').trim().replace(/^\/+|\/+$/g,'')
  if (!path || /[\\\x00-\x1f]|^https?:|^[a-z]:/i.test(path) || path.split('/').some(p => !p.trim() || p==='.' || p==='..')) throw new Error('Enter the existing matter folder path in OneDrive, such as All Matters/Open Cases/Client. A missing matter folder will not be created.')
  if (path.length > 240) throw new Error('The matter folder path is too long for email subfolders.')
  return path
}
const people = values => (values || []).map(x => ({ name: x.emailAddress?.name || '', address: (x.emailAddress?.address || '').toLowerCase() })).filter(x=>x.address)
export async function archiveIdentity(raw, accountEmail) {
  if (!raw.id || raw.isDraft || !raw.body || !('content' in raw.body)) throw new Error('Open a complete received or sent email. Drafts and previews cannot be archived.')
  const from = people([raw.from])[0] || {name:'',address:''}, to=people(raw.toRecipients), cc=people(raw.ccRecipients)
  const date = raw.sentDateTime || raw.receivedDateTime
  if (!date || Number.isNaN(Date.parse(date))) throw new Error('The email has no valid message date.')
  const headers = Object.fromEntries((raw.internetMessageHeaders || []).map(h=>[h.name.toLowerCase(),h.value]))
  const messageId = String(raw.internetMessageId || '').trim().toLowerCase()
  // Graph IDs change when mail moves. Internet Message-ID and message content do not.
  const canonical = JSON.stringify({messageId:messageId || `${accountEmail}:${raw.id}`,from,to,cc,subject:raw.subject || '',date,body:raw.body})
  const snapshotKey = await digest(canonical)
  const rootId = (headers.references || headers['in-reply-to'] || messageId).match(/<[^>]+>/)?.[0]?.toLowerCase() || raw.conversationId || snapshotKey
  const threadKey = await digest(raw.conversationId || rootId)
  const subject = chainSubject(raw.subject), threadFolder = `${safeName(subject,60)} [${threadKey.slice(0,12)}]`
  const short = person => safeName(person?.name?.trim().split(/\s+/).at(-1) || person?.address?.split('@')[0] || 'Unknown',20)
  const summary = (list,label) => list.length ? ` - ${label} ${short(list[0])}${list.length>1?` +${list.length-1}`:''}` : ''
  const stamp = new Date(date).toISOString().replace(/[-:]/g,'').replace('T','-').slice(0,15)+'Z'
  const fileName = `${stamp} - ${safeName(subject,45)} - From ${short(from)}${summary(to,'To')}${summary(cc,'CC')} [${snapshotKey.slice(0,16)}].pdf`
  return {snapshotKey,threadKey,threadFolder,conversationId:raw.conversationId || '',fileName,subject:raw.subject || '(no subject)',chainSubject:subject,date,from,to,cc,accountEmail,sourceId:raw.id,internetMessageId:messageId}
}
export function archiveSearch(rows, query = '') {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  return rows.filter(row => terms.every(term => JSON.stringify(row.payload || {}).toLowerCase().includes(term)))
}
