import { firmDate } from '../mioDailyTrust.js'
import { messageKey } from '../dashboard/model.js'
export const emailBillingStorageKey = userId => `mio-email-billing-review-v1:${userId}`
export const EMAIL_BILLING_DESCRIPTIONS = {
  save: 'Read/review email and save to client file',
  read: 'Received/read email related to matter',
  move: 'Received/read/dispose of matter email',
  reply: 'Received/read/reply to matter email',
  new: 'Draft/send matter email',
}
export function emailBillingProposals(messages, action, defaultsFor = () => ({}), eventKey = '', now = new Date()) {
  const unique = [...new Map(messages.map(message => [messageKey(message), message])).values()]
  return unique.filter(message => message.matches?.length || ['reply','new'].includes(action)).map(message => {
    const matches = [...new Map((message.matches || []).map(match => [String(match.matterId), match])).values()]
    const matterId = matches.length === 1 ? String(matches[0].matterId) : ''
    const defaults = defaultsFor(matterId) || {}
    return { id: crypto.randomUUID(), sourceKey: `${action}:${eventKey || messageKey(message)}`, action, sourceId: message.id, internetMessageId: message.internetMessageId || '', accountEmail: message.accountEmail, subject: message.subject || '(no subject)', matches, matter_id: matterId, date: firmDate(now), minutes: 6, rate: defaults.rate ?? '', description: EMAIL_BILLING_DESCRIPTIONS[action], checked: !!matterId, status: 'pending', error: '', created_at: now.toISOString() }
  })
}
export function mergeEmailBillingProposals(current, proposals) {
  const result = current.map(row => ({...row}))
  for (const proposal of proposals) {
    const exact = result.find(row => row.sourceKey === proposal.sourceKey || (row.archiveId && row.archiveId === proposal.archiveId))
    if (exact) continue
    const related = result.find(row => row.status === 'pending' && row.date === proposal.date && row.accountEmail === proposal.accountEmail && (row.sourceId === proposal.sourceId || row.internetMessageId && proposal.internetMessageId && row.internetMessageId.toLowerCase() === proposal.internetMessageId.toLowerCase()) && row.matter_id === proposal.matter_id && (row.action === 'save' || proposal.action === 'save'))
    if (related) {
      // Preserve edited time/rate and the stable billing ID for one combined activity.
      related.savedToClientFile = true; related.archiveId ||= proposal.archiveId
      if (related.action === 'save' && proposal.action !== 'save') { related.action = proposal.action; related.description = proposal.description }
      if (!/save to client file/i.test(related.description)) related.description += '; save to client file'
      related.sourceAliases = [...new Set([...(related.sourceAliases || []), proposal.sourceKey])]
    } else if (!result.some(row => row.sourceAliases?.includes(proposal.sourceKey))) result.push(proposal)
  }
  return result
}
export function approvedEmailBillingContext(row) {
  const minutes = Number(row.minutes), rate = Number(row.rate)
  if (!row.matter_id) throw new Error('Choose an open matter.')
  if (!Number.isFinite(minutes) || minutes <= 0) throw new Error('Enter time greater than zero.')
  if (String(row.rate).trim() === '' || !Number.isFinite(rate) || rate < 0) throw new Error('Enter a valid hourly rate.')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date || '') || Number.isNaN(Date.parse(`${row.date}T12:00:00Z`)) || new Date(`${row.date}T12:00:00Z`).toISOString().slice(0,10) !== row.date) throw new Error('Enter a valid billing date.')
  if (!String(row.description || '').trim()) throw new Error('Enter a billing description.')
  return { id: row.id, entry_type: 'time', matter_id: row.matter_id, date: row.date, billing_time: Number((minutes / 60).toFixed(6)), rate, description: row.description.trim(), source_email_action: row.action, source_email_event_key: row.sourceKey, source_email_message_id: row.sourceId, source_email_account: row.accountEmail, source_email_subject: row.subject, source_email_internet_message_id: row.internetMessageId || '', ...(row.archiveId ? { source_email_archive_id: row.archiveId } : {}) }
}
