import { graphRequest } from '../paralegal/microsoft/graph.js'
import { checkedPage, folderPath } from './browse.js'
export function nativeResponseSentAt(message = {}) {
  if (message.isDraft) return ''
  const props = new Map((message.singleValueExtendedProperties || []).map(property => [property.id.toLowerCase(), property.value]))
  if (![102,103].includes(Number(props.get('integer 0x1081')))) return ''
  const date = Date.parse(props.get('systemtime 0x1082')), received = Date.parse(message.receivedDateTime)
  return Number.isFinite(date) && date <= Date.now() + 300000 && (!Number.isFinite(received) || date >= received) ? new Date(date).toISOString() : ''
}
function parentIds(message) { return (message.internetMessageHeaders || []).filter(header => String(header.name).toLowerCase() === 'in-reply-to').flatMap(header => String(header.value).match(/<[^<>\s]+>/g) || []) }
export function matchSentResponses(messages, sent, firmAccounts) {
  const out = {}
  for (const message of messages) {
    if (!message.internetMessageId || message.isDraft) continue
    const replies = sent.filter(reply => !reply.isDraft && reply.sentDateTime && firmAccounts.includes(String(reply.from?.emailAddress?.address || '').toLowerCase()) && parentIds(reply).includes(message.internetMessageId) && Date.parse(reply.sentDateTime) >= Date.parse(message.receivedDateTime || 0) && Date.parse(reply.sentDateTime) <= Date.now() + 300000)
    const latest = replies.sort((a,b) => Date.parse(b.sentDateTime) - Date.parse(a.sentDateTime))[0]
    if (latest) out[`${message.accountEmail}::${message.id}`] = { sentAt: latest.sentDateTime, from: latest.from.emailAddress.address, evidence: 'sent-message-parent' }
  }
  return out
}
export async function recentSentResponses({ accountEmail, accessToken, since, fetchImpl }) {
  const path = folderPath(accountEmail, 'sentitems', true), messages = []
  let page = path
  for (let number = 0; page && number < 3; number++) {
    const { data } = await graphRequest({ accessToken, path: page, query: number ? {} : { $top: 100, $orderby: 'sentDateTime desc', $filter: `sentDateTime ge ${since}`, $select: 'id,isDraft,from,sentDateTime,internetMessageHeaders' }, fetchImpl })
    messages.push(...(data.value || []))
    page = data['@odata.nextLink'] ? checkedPage(data['@odata.nextLink'], path) : ''
  }
  return { messages, truncated: !!page }
}
