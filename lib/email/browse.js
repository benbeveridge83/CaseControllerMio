import { graphRequest } from '../paralegal/microsoft/graph.js'
export function folderPath(accountEmail, folderId = '', messages = false) {
  const base = `/users/${encodeURIComponent(accountEmail)}/mailFolders`
  return base + (folderId ? `/${encodeURIComponent(folderId)}/${messages ? 'messages' : 'childFolders'}` : '')
}
export function checkedPage(link, expectedPath) {
  const url = new URL(link)
  if (url.origin !== 'https://graph.microsoft.com' || decodeURIComponent(url.pathname) !== decodeURIComponent('/v1.0' + expectedPath)) throw Object.assign(new Error('Invalid Outlook continuation page.'), { statusCode: 400 })
  return url.toString()
}
export async function browseFolderPage({ accessToken, accountEmail, folderId, nextPage, fetchImpl }) {
  const path = folderPath(accountEmail, folderId, true)
  const query = nextPage ? {} : { $top: 50, $orderby: 'receivedDateTime desc', $select: 'id,subject,from,toRecipients,ccRecipients,receivedDateTime,hasAttachments,isRead,isDraft,parentFolderId,bodyPreview,body,conversationId,webLink' }
  const { data } = await graphRequest({ accessToken, path: nextPage ? checkedPage(nextPage, path) : path, query, fetchImpl })
  return { items: data.value || [], nextPage: data['@odata.nextLink'] ? checkedPage(data['@odata.nextLink'], path) : '' }
}
export async function browseFolders({ accessToken, accountEmail, parentId = '', fetchImpl }) {
  const path = folderPath(accountEmail, parentId), items = [], seen = new Set()
  let page = path
  while (page) {
    if (seen.has(page) || seen.size >= 50) throw new Error('Too many or repeated Outlook folder pages.')
    seen.add(page)
    const { data } = await graphRequest({ accessToken, path: page, query: page === path ? { $top: 100 } : {}, fetchImpl })
    items.push(...(data.value || []))
    page = data['@odata.nextLink'] ? checkedPage(data['@odata.nextLink'], path) : ''
  }
  return items
}
