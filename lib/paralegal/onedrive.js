// Graph-backed OneDrive actions. Wires the tool schemas (onedriveTools.js) to the
// existing Microsoft Graph client using the stored delegated token.
import * as graph from './microsoft/graph.js'
import { createOneDriveActions } from './onedriveTools.js'

export function createOneDriveActionsWithGraph({ loadToken, graphImpl = graph }) {
  async function withToken(fn) {
    const token = await loadToken()
    if (!token?.accessToken) throw Object.assign(new Error('Connect Outlook before using OneDrive.'), { code: 'MS_NO_TOKEN', statusCode: 409 })
    return fn(token.accessToken)
  }
  return createOneDriveActions({
    findFolder: async (matterName) => withToken((accessToken) => graphImpl.findDriveItemByPath({ accessToken, folderPath: `Matters/${matterName}` })),
    listFolder: async (folderId) => withToken((accessToken) => graphImpl.listDriveChildren({ accessToken, itemId: folderId })),
    searchDocuments: async (query) => withToken((accessToken) => graphImpl.searchDrive({ accessToken, query })),
  })
}
