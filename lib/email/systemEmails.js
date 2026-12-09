// Deterministic automation grouping; no AI classification or matter match needed.
export function systemEmailSection(message = {}) {
  const sender = String(message.from || '').trim().toLowerCase()
  const domain = sender.split('@')[1] || ''
  const subject = String(message.subject || '').replace(/^(?:(?:re|fw|fwd)\s*:\s*)+/gi, '').trim()
  if (['research.txcourts.gov','researchtx.com','research.txcourts.net'].some(d => domain === d || domain.endsWith('.' + d)) || /(?:re\s*:?\s*search\s*tx|researchtx)\b|daily case activity summary/i.test(String(message.subject || ''))) return 'research'
  if (/^(?:filing\s+(?:submitted|accepted|rejected|returned)|notification\s+of\s+(?:service|filing)|(?:e[- ]?filing|e[- ]?service)\s+(?:notification|confirmation|receipt)|(?:envelope|submission)\s+(?:accepted|submitted|rejected|returned)|service\s+(?:notification|receipt|confirmation))/i.test(subject)) return 'efile'
  const provider = ['tylertech.cloud','efiletexas.gov','txcourts.gov'].some(d => domain === d || domain.endsWith('.' + d))
  if (provider && /\b(?:filing|filed|envelope|e[- ]?service|notification of service)\b/i.test(subject) && /(?:no[-_.]?reply|notification|efile|efiling)/i.test(sender)) return 'efile'
  return ''
}

export function isVoicemailEmail(message = {}) { return /\b(?:pbx(?:act)?[\s:-]*)?voice[\s-]?mail(?:\s+notification)?\b/i.test(String(message.subject || '')) }
