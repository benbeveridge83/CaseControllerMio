export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024
export const DIRECT_ATTACHMENT_BYTES = 3 * 1024 * 1024
export const UPLOAD_CHUNK_BYTES = 1024 * 1024
export function escapeHtml(value) { return String(value || '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;') }
export function plainReplyHtml(value) { return String(value || '').split('\n').map(line => `<div>${escapeHtml(line) || '<br>'}</div>`).join('') }
export function cleanReplyHtml(value) {
  const source = String(value || '').slice(0, 200000).replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|iframe|object|svg|math)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
  const allowed = new Set(['div','p','br','b','strong','i','em','u','s','ul','ol','li','blockquote','span','a'])
  return (source.match(/<[^>]*>|[^<]+|</g) || []).map(token => {
    if (!token.startsWith('<')) return token.replace(/&(?!(?:amp|lt|gt|quot|apos|nbsp|#\d+|#x[\da-f]+);)/gi, '&amp;').replaceAll('>', '&gt;')
    const tag = token.match(/^<\s*(\/?)\s*([a-z][a-z0-9]*)\b[^>]*>$/i)
    if (!tag || !allowed.has(tag[2].toLowerCase())) return ''
    const name = tag[2].toLowerCase()
    if (tag[1]) return name === 'br' ? '' : `</${name}>`
    if (name === 'a') {
      const href = token.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i)
      const url = (href?.[1] || href?.[2] || '').trim()
      return /^(https?:\/\/|mailto:)/i.test(url) ? `<a href="${escapeHtml(url)}" rel="noopener noreferrer">` : '<a>'
    }
    return `<${name}>`
  }).join('')
}
export function replyText(html) { return String(html || '').replace(/<[^>]*>/g, ' ').replace(/&(?:nbsp|#160);/gi, ' ').trim() }
export function recipientAddresses(value) {
  const entries = Array.isArray(value) ? value : String(value || '').split(/[;,\n]/)
  if (entries.length > 100) throw new Error('Use no more than 100 recipients per field.')
  return [...new Set(entries.map(item => {
    const raw = typeof item === 'object' ? item?.emailAddress?.address || item?.address || '' : String(item)
    const address = (raw.match(/<([^<>]+)>/)?.[1] || raw).trim().toLowerCase()
    if (!address) return ''
    if (!/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(address)) throw new Error(`Invalid email address: ${address}`)
    return address
  }).filter(Boolean))]
}
export function composerPatch(input = {}) {
  const to = recipientAddresses(input.to), cc = recipientAddresses(input.cc).filter(a => !to.includes(a)), bcc = recipientAddresses(input.bcc).filter(a => !to.includes(a) && !cc.includes(a))
  const subject = String(input.subject || '').trim()
  if (subject.length > 998 || /[\r\n]/.test(subject)) throw new Error('Enter a subject on one line, under 999 characters.')
  const html = cleanReplyHtml(input.html)
  const asRecipients = list => list.map(address => ({ emailAddress: { address } }))
  return { toRecipients: asRecipients(to), ccRecipients: asRecipients(cc), bccRecipients: asRecipients(bcc), subject, html }
}
export function attachmentMeta(file = {}) {
  const name = String(file.name || '').trim(), size = Number(file.size)
  if (!name || name.length > 250 || /[\x00-\x1f\/\\]/.test(name)) throw new Error('Choose an attachment with a valid filename.')
  if (!Number.isInteger(size) || size <= 0 || size > MAX_ATTACHMENT_BYTES) throw new Error('Each attachment must be nonempty and no larger than 25 MB.')
  return { name, size, contentType: String(file.contentType || 'application/octet-stream').slice(0, 200) }
}
export function outlookUploadUrl(value) {
  const url = new URL(value)
  if (url.protocol !== 'https:' || !['outlook.office.com','outlook.office365.com'].includes(url.hostname) || url.username || url.password || url.port) throw new Error('Outlook returned an unsupported upload destination.')
  return url.toString()
}
