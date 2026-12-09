import { firmDate } from '../mioDailyTrust.js'
import { messageKey } from '../dashboard/model.js'
export const emailBillingStorageKey = userId => `mio-email-billing-review-v1:${userId}`
export const EMAIL_BILLING_DESCRIPTIONS = {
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
    return { id: crypto.randomUUID(), sourceKey: `${action}:${eventKey || messageKey(message)}`, action, sourceId: message.id, accountEmail: message.accountEmail, subject: message.subject || '(no subject)', matches, matter_id: matterId, date: firmDate(now), minutes: 6, rate: defaults.rate ?? '', description: EMAIL_BILLING_DESCRIPTIONS[action], checked: !!matterId, status: 'pending', error: '', created_at: now.toISOString() }
  })
}
export function mergeEmailBillingProposals(current, proposals) {
  const keys = new Set(current.map(row => row.sourceKey))
  return [...current, ...proposals.filter(row => { if (keys.has(row.sourceKey)) return false; keys.add(row.sourceKey); return true })]
}
export function approvedEmailBillingContext(row) {
  const minutes = Number(row.minutes), rate = Number(row.rate)
  if (!row.matter_id) throw new Error('Choose an open matter.')
  if (!Number.isFinite(minutes) || minutes <= 0) throw new Error('Enter time greater than zero.')
  if (String(row.rate).trim() === '' || !Number.isFinite(rate) || rate < 0) throw new Error('Enter a valid hourly rate.')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date || '') || Number.isNaN(Date.parse(`${row.date}T12:00:00Z`)) || new Date(`${row.date}T12:00:00Z`).toISOString().slice(0,10) !== row.date) throw new Error('Enter a valid billing date.')
  if (!String(row.description || '').trim()) throw new Error('Enter a billing description.')
  return { id: row.id, entry_type: 'time', matter_id: row.matter_id, date: row.date, billing_time: Number((minutes / 60).toFixed(6)), rate, description: row.description.trim(), source_email_action: row.action, source_email_event_key: row.sourceKey, source_email_message_id: row.sourceId, source_email_account: row.accountEmail, source_email_subject: row.subject }
}
