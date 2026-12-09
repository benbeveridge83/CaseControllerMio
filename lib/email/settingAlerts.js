// Email wrapper around the Service Inbox's existing filing-date scanner.
// Dates are evidence for review, never automatically inferred calendar events.
const LEGAL = /\b(?:hearings?|trial|pre[- ]?trial|settings?|submission|docket|court(?:room)?|appearances?|mediation|deposition|permanency|status conference|case management conference|zoom|judge)\b/i
const EXPLICIT = /\b(?:(?:hearing|trial|setting|submission)\s+notice|scheduling\s+order|docket\s+control\s+order|order\s+(?:setting|to\s+appear)|notice\s+of\s+(?:hearing|setting|trial|submission|court proceeding|deposition)|(?:hearing|trial|case|matter|motion|mediation|deposition)\s+(?:(?:is|has been|was|will be)\s+)?(?:set|scheduled|reset|rescheduled|continued)\b|(?:set|scheduled)\s+for\s+(?:hearing|trial|submission)|(?:will|shall|to)\s+be\s+heard|(?:hearing|trial|submission)\s+date)\b/i
const CHANGE = /\b(?:cancel(?:led|ed|lation)?|reschedul\w*|reset|continu(?:ed|ance)|postpon\w*|vacat\w*)\b/i
const OPTIONAL = /\b(?:CLE|webinar|newsletter|daily case activity summary|weekly digest|register now|discount|training course|conference registration|marketing)\b/i
const MONTH = '(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)'
const DATE_PATTERN = new RegExp(`\\b(?:20\\d{2}-\\d{1,2}-\\d{1,2}|\\d{1,2}[/.-]\\d{1,2}(?:[/.-](?:20\\d{2}|\\d{2}))?|${MONTH}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+20\\d{2})?|\\d{1,2}(?:st|nd|rd|th)?\\s+(?:day of\\s+)?${MONTH}\\.?(?:,?\\s+20\\d{2})?|today|tomorrow|next\\s+(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday))\\b`, 'gi')
const TIME_PATTERN = /\b(?:(?:1[0-2]|0?\d)(?::[0-5]\d)?\s*(?:a\.?m\.?|p\.?m\.?)|(?:[01]?\d|2[0-3]):[0-5]\d|noon|midnight)\b/gi
function readable(value) {
  return String(value || '').replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g,' ').replace(/&(?:nbsp|amp|lt|gt|quot|#\d+);/gi,' ').replace(/\s+/g,' ').trim()
}
function fallbackScan(text) {
  const candidates = []
  for (const [kind, regex] of [['date', DATE_PATTERN], ['time', TIME_PATTERN]]) {
    for (const match of text.matchAll(regex)) {
      const before = text.slice(Math.max(0, match.index - 85), match.index)
      if (/(?:e[- ]?filed|file[- ]?stamp|date filed|filed on|filing (?:accepted|submitted) on)[^.!?]{0,60}$/i.test(before)) continue
      candidates.push({ kind, raw: match[0], context: text.slice(Math.max(0, match.index - 90), match.index + match[0].length + 110) })
    }
  }
  return { candidates }
}
export function emailSettingAlert(message = {}, scanSettingText) {
  if (message.isDraft) return null
  const subject = readable(message.subject)
  const body = readable(message.body || message.matchingText || message.bodyPreview)
  const attachmentNames = (message.attachments || []).map(file => file.name || '').join(' ')
  const text = `${subject}\n${body}\n${attachmentNames}`.slice(0,24000)
  const explicit = EXPLICIT.test(text)
  if (!LEGAL.test(text) && !explicit) return null
  if (OPTIONAL.test(text) && !explicit) return null
  let scan
  try { scan = scanSettingText ? scanSettingText(text) : fallbackScan(text) } catch { scan = fallbackScan(text) }
  const candidates = (scan.candidates || []).filter(item => !item.excluded)
  const dates = [...new Set(candidates.filter(item => item.kind === 'date').map(item => item.raw))].slice(0,6)
  const times = [...new Set(candidates.filter(item => item.kind === 'time').map(item => item.raw))].slice(0,4)
  const changed = CHANGE.test(text) && LEGAL.test(text)
  // A generic reference with neither a schedule nor a date is not a setting.
  const attachmentReview = message.hasAttachments && /\b(?:hearing|trial|setting|submission|docket|mediation|deposition|scheduling)\b/i.test(text)
  if (!explicit && !changed && !dates.length && !times.length && !attachmentReview) return null
  const proposed = /\b(?:available|availability|propos\w*|could we|can we|would .*work|possible dates?|request(?:ing)? (?:a )?(?:date|hearing))\b/i.test(text)
  const level = changed || (explicit && !proposed) ? 'high' : 'possible'
  const title = changed ? 'Setting change / cancellation — review' : level === 'high' ? 'Hearing / setting notice — verify date' : 'Possible hearing / setting — review'
  const position = text.search(LEGAL), context = text.slice(Math.max(0,position - 60), Math.max(0,position) + 230).replace(/\s+/g,' ').trim()
  return { level, title, dates, times, context, fingerprint: JSON.stringify([subject.toLowerCase(), title, dates, times]), scope: 'Email subject and readable email text; attachments are not scanned.' }
}
export function settingReviewMatches(alert, review) { return !!alert && review?.fingerprint === alert.fingerprint }
