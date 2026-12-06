// OneDrive tools for the Paralegal agent: locate matter folders, list documents,
// and search. The Graph-backed implementation is injected so these are unit-testable.

export const ONEDRIVE_TOOL_SCHEMAS = Object.freeze([
  {
    type: 'function',
    function: {
      name: 'onedrive_find_matter_folder',
      description: 'Locate the OneDrive folder for a matter by name.',
      parameters: { type: 'object', properties: { matterName: { type: 'string' } }, required: ['matterName'], additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'onedrive_list_folder',
      description: 'List documents in a OneDrive folder.',
      parameters: { type: 'object', properties: { folderId: { type: 'string' } }, required: ['folderId'], additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'onedrive_search_documents',
      description: 'Search the connected OneDrive for documents.',
      parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false },
    },
  },
])

export function createOneDriveActions({ findFolder, listFolder, searchDocuments }) {
  return {
    findMatterFolder: (args) => findFolder(args.matterName),
    listFolder: (args) => listFolder(args.folderId),
    searchDocuments: (args) => searchDocuments(args.query),
  }
}

export async function dispatchOneDriveTool(name, args, ctx) {
  switch (name) {
    case 'onedrive_find_matter_folder': return ctx.findMatterFolder(args || {})
    case 'onedrive_list_folder': return ctx.listFolder(args || {})
    case 'onedrive_search_documents': return ctx.searchDocuments(args || {})
    default:
      throw Object.assign(new Error(`Unknown OneDrive tool: ${name}`), { code: 'UNKNOWN_TOOL' })
  }
}
