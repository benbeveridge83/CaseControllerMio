import { RESPONSE_EXPAND } from './responseFields.js'
import { graphRequest } from '../paralegal/microsoft/graph.js'
export function folderPath(accountEmail, folderId = '', messages = false) {
  const base = `/users/${encodeURIComponent(accountEmail)}/mailFolders`
  return base + (folderId ? `/${encodeURIComponent(folderId)}/${messages ? 'messages' : 'childFolders'}` : '')
}
// Graph uses both /mailFolders/id and /mailFolders('id') in next links.
// Compare decoded path components rather than their URL spelling. Folder IDs
// remain case-sensitive; only UPNs and well-known folder names are folded.
function pageParts(path) {
  return path.split('/').filter(Boolean).flatMap(segment => {
    const value = decodeURIComponent(segment)
    const keyed = value.match(/^(users|mailFolders)\('((?:[^']|'')*)'\)$/i)
    return keyed ? [keyed[1], keyed[2].replaceAll("''", "'")] : [value]
  })
}
export function checkedPage(link, expectedPath, { folderAliases = [] } = {}) {
  try {
    const url = new URL(link), actual = pageParts(url.pathname), expected = pageParts('/v1.0' + expectedPath)
    const samePath = actual.length === expected.length && expected.every((part, index) => {
      if (expected[index - 1] === 'users') return part.toLowerCase() === actual[index].toLowerCase()
      if (expected[index - 1] === 'mailFolders') {
        const aliases = [part, ...folderAliases]
        return aliases.some(alias => alias === actual[index] || (/^(inbox|drafts|sentitems|deleteditems|junkemail|archive|outbox)$/i.test(alias) && alias.toLowerCase() === actual[index].toLowerCase()))
      }
      return part === actual[index]
    })
    if (url.origin !== 'https://graph.microsoft.com' || url.username || url.password || url.hash || !samePath) throw new Error('Invalid path')
    return url.toString()
  } catch { throw Object.assign(new Error('Invalid Outlook continuation page.'), { statusCode: 400 }) }
}
export async function browseFolderPage({ accessToken, accountEmail, folderId, nextPage, folderAliases = [], fetchImpl }) {
  const path = folderPath(accountEmail, folderId, true)
  const query = nextPage ? {} : { $top: 50, $orderby: 'receivedDateTime desc', $expand: RESPONSE_EXPAND, $select: 'id,internetMessageId,subject,from,toRecipients,ccRecipients,receivedDateTime,hasAttachments,isRead,isDraft,parentFolderId,bodyPreview,body,conversationId,webLink' }
  const { data } = await graphRequest({ accessToken, path: nextPage ? checkedPage(nextPage, path, { folderAliases }) : path, query, fetchImpl })
  return { items: data.value || [], nextPage: data['@odata.nextLink'] ? checkedPage(data['@odata.nextLink'], path, { folderAliases }) : '' }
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
