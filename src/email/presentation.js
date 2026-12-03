export function clientNameFor(matter = {}) {
  const client = Array.isArray(matter.clients) ? matter.clients[0] : matter.clients
  return [client?.first_name, client?.last_name].filter(Boolean).join(' ') || matter.client_name || 'Client not linked'
}
export function mailboxLabel(email = '') {
  const local = email.split('@')[0]
  return ({ ben: 'Ben', service: 'Service', office: 'Office', billing: 'Billing' })[local] || email
}
export function emailTimeContext(message, matterId = '') {
  const matches = message.matches || []
  return { entry_type: 'time', matter_id: matterId || (matches.length === 1 ? matches[0].matterId : ''), billing_time: 0.1, description: 'Respond to matter email' }
}
export function readSuggestion(message, resolutions = {}) {
  const text = `${message.subject || ''}\n${message.bodyPreview || ''}`
  if (message.isDraft) return ''
  if (/\b(action required|payment failed|credit card failure|deadline|due date|please (respond|sign|review)|hearing|trial|mediation)\b/i.test(text)) return ''
  const states = (message.categories || []).map(c => resolutions[`${message.id}::${c}`])
  if (states.length && states.every(s => s?.resolved === true || s === true)) return 'All email categories are resolved.'
  if (/\b(unsubscribe|newsletter|special offer|weekly digest|promotional)\b/i.test(text)) return 'Newsletter or promotional email; review before moving.'
  if (/\b(thank you|thanks|received with thanks|receipt acknowledged)\b[.!\s]*$/i.test(text.trim()) && !message.hasAttachments) return 'Acknowledgment with no apparent next step; review before moving.'
  return ''
}
// Untrusted email HTML is isolated in a script-free sandbox with network loads
// blocked. Strip active elements, remote images and unsafe links as well.
export function emailDocument(body = '') {
  const doc = new DOMParser().parseFromString(String(body), 'text/html')
  doc.querySelectorAll('script,iframe,object,embed,form,input,button,textarea,select,link,meta,base,svg,math,audio,video,source').forEach(n => n.remove())
  doc.querySelectorAll('*').forEach(node => {
    for (const attr of [...node.attributes]) {
      if (!['href','src','alt','title','style','width','height','colspan','rowspan','dir'].includes(attr.name.toLowerCase())) node.removeAttribute(attr.name)
    }
    if (node.hasAttribute('src') && !/^data:image\/(png|jpeg|gif|webp);base64,/i.test(node.getAttribute('src'))) node.removeAttribute('src')
    if (node.hasAttribute('href')) {
      if (!/^(https?:|mailto:)/i.test(node.getAttribute('href'))) node.removeAttribute('href')
      else { node.setAttribute('target', '_blank'); node.setAttribute('rel', 'noopener noreferrer') }
    }
  })
  return `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"><style>body{font:15px/1.65 system-ui,sans-serif;color:#172b3a;padding:16px;overflow-wrap:anywhere}img{max-width:100%;height:auto}table{max-width:100%}pre{white-space:pre-wrap}blockquote{margin:16px 0;padding-left:14px;border-left:3px solid #dce5ec;color:#52616e}a{color:#17675e}</style></head><body>${doc.body.innerHTML}</body></html>`
}
