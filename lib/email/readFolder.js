import { graphRequest } from '../paralegal/microsoft/graph.js'

export async function listReadFolders({ accessToken, accountEmail, fetchImpl, preferTop = false }) {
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
  const top = roots.filter(f => String(f.displayName || '').trim().toLowerCase() === 'read')
  if (preferTop && top.length === 1) return top.map(f => ({ ...f, path: f.displayName, depth: 0 }))
  const queue = roots.map(f => ({ ...f, path: f.displayName, depth: 0 })), matches = [], visited = new Set()
  while (queue.length) {
    const folder = queue.shift()
    if (visited.has(folder.id)) continue
    visited.add(folder.id)
    if (visited.size > 500) throw new Error('Too many Outlook folders to resolve Read safely.')
    if (String(folder.displayName || '').trim().toLowerCase() === 'read') matches.push(folder)
    if (folder.childFolderCount) {
      const children = await list(`${base}/mailFolders/${encodeURIComponent(folder.id)}/childFolders?$top=100&$select=id,displayName,childFolderCount`)
      queue.push(...children.map(f => ({ ...f, path: `${folder.path} / ${f.displayName}`, depth: folder.depth + 1 })))
    }
  }
  return matches
}

export async function findReadFolder({ accessToken, accountEmail, preferredFolderId, fetchImpl }) {
  if (preferredFolderId) {
    const { data } = await graphRequest({ accessToken, path: `/users/${encodeURIComponent(accountEmail)}/mailFolders/${encodeURIComponent(preferredFolderId)}`, query: { $select: 'id,displayName' }, fetchImpl })
    if (String(data.displayName || '').trim().toLowerCase() !== 'read') throw Object.assign(new Error('The selected destination is not a Read folder in this mailbox.'), { statusCode: 409 })
    return data
  }
  const matches = await listReadFolders({ accessToken, accountEmail, fetchImpl, preferTop: true })
  const top = matches.filter(f => f.depth === 0)
  if (top.length === 1) return top[0]
  if (matches.length === 1) return matches[0]
  if (matches.length > 1) throw Object.assign(new Error(`Choose which Read folder to use for ${accountEmail}.`), { statusCode: 409, code: 'READ_FOLDER_AMBIGUOUS', accountEmail, folders: matches.map(f => ({ id: f.id, name: f.displayName, path: f.path })) })
  throw new Error(`No Read folder exists in ${accountEmail}. Create it in Outlook, then try again.`)
}

export async function moveMessageToRead({ accessToken, accountEmail, messageId, preferredFolderId, fetchImpl }) {
  const folder = await findReadFolder({ accessToken, accountEmail, preferredFolderId, fetchImpl })
  const result = await graphRequest({ accessToken, path: `/users/${encodeURIComponent(accountEmail)}/messages/${encodeURIComponent(messageId)}/move`, method: 'POST', body: { destinationId: folder.id }, fetchImpl })
  return { ...result, destination: { id: folder.id, name: folder.displayName, accountEmail } }
}
