import { graphRequest } from '../paralegal/microsoft/graph.js'

// Resolve Read in the source mailbox only. Prefer a top-level Read; otherwise
// require exactly one nested match. Never create or guess a destination.
export async function findReadFolder({ accessToken, accountEmail, fetchImpl }) {
  const base = `/users/${encodeURIComponent(accountEmail)}`
  async function list(path) {
    const items = [], seen = new Set()
    while (path) {
      if (seen.has(path)) throw new Error('Repeated Outlook folder page.')
      seen.add(path)
      const { data } = await graphRequest({ accessToken, path, fetchImpl })
      items.push(...(data.value || []))
      path = data['@odata.nextLink'] || ''
      if (path && (!path.startsWith('https://graph.microsoft.com/v1.0/') || new URL(path).origin !== 'https://graph.microsoft.com')) throw new Error('Invalid Outlook folder page.')
    }
    return items
  }
  const roots = await list(`${base}/mailFolders?$top=100&$select=id,displayName,childFolderCount`)
  const namedRead = f => String(f.displayName || '').trim().toLowerCase() === 'read'
  const top = roots.filter(namedRead)
  if (top.length === 1) return top[0]
  if (top.length > 1) throw new Error(`More than one top-level Read folder exists in ${accountEmail}.`)
  const queue = roots.filter(f => f.childFolderCount), matches = [], visited = new Set()
  while (queue.length) {
    const parent = queue.shift()
    if (visited.has(parent.id)) continue
    visited.add(parent.id)
    if (visited.size > 500) throw new Error('Too many Outlook folders to resolve Read safely.')
    const children = await list(`${base}/mailFolders/${encodeURIComponent(parent.id)}/childFolders?$top=100&$select=id,displayName,childFolderCount`)
    matches.push(...children.filter(namedRead))
    queue.push(...children.filter(f => f.childFolderCount))
  }
  if (matches.length !== 1) throw new Error(matches.length ? `Multiple Read subfolders exist in ${accountEmail}. Use one top-level Read folder.` : `No Read folder exists in ${accountEmail}. Create it in Outlook, then try again.`)
  return matches[0]
}

export async function moveMessageToRead({ accessToken, accountEmail, messageId, fetchImpl }) {
  const folder = await findReadFolder({ accessToken, accountEmail, fetchImpl })
  const result = await graphRequest({ accessToken, path: `/users/${encodeURIComponent(accountEmail)}/messages/${encodeURIComponent(messageId)}/move`, method: 'POST', body: { destinationId: folder.id }, fetchImpl })
  return { ...result, destination: { id: folder.id, name: folder.displayName, accountEmail } }
}
