// Model-independent Court Records tools (OpenAI function shape; Claude/DeepSeek
// map the same schemas). Dispatch routes to injected adapters.

export const COURT_TOOL_SCHEMAS = Object.freeze([
  {
    type: 'function',
    function: {
      name: 'court_portal_list',
      description: 'List the configured court portals.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'court_docket_retrieve',
      description: 'Retrieve docket entries for a county and cause number.',
      parameters: {
        type: 'object',
        properties: { county: { type: 'string' }, causeNumber: { type: 'string' }, matterId: { type: 'string' } },
        required: ['county', 'causeNumber'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'court_filing_download',
      description: 'Download an authorized court filing.',
      parameters: {
        type: 'object',
        properties: { documentKey: { type: 'string' }, matterId: { type: 'string' } },
        required: ['documentKey'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'court_parties_extract',
      description: 'Extract parties, roles, and attorneys from docket records.',
      parameters: {
        type: 'object',
        properties: { docket: { type: 'object' } },
        required: ['docket'],
        additionalProperties: false,
      },
    },
  },
])

export async function dispatchCourtTool(name, args, ctx) {
  switch (name) {
    case 'court_portal_list': return ctx.listPortals()
    case 'court_docket_retrieve': return ctx.retrieveDocket(args || {})
    case 'court_filing_download': return ctx.downloadFiling(args?.documentKey, args?.matterId)
    case 'court_parties_extract': return ctx.extractParties(args?.docket)
    default:
      throw Object.assign(new Error(`Unknown court tool: ${name}`), { code: 'UNKNOWN_TOOL' })
  }
}
