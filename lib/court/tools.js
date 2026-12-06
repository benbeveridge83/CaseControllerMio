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
      description: 'Retrieve docket entries for a county and cause number. mode="missing" returns only filings Mio does not already have; mode="all" returns everything.',
      parameters: {
        type: 'object',
        properties: { county: { type: 'string' }, causeNumber: { type: 'string' }, matterId: { type: 'string' }, mode: { type: 'string', enum: ['all', 'missing'] } },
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
  {
    type: 'function',
    function: {
      name: 'court_parties_apply',
      description: 'Apply approved party changes (additions/updates) to a matter. Only called after the user approves the proposed changes; never overwrites without review.',
      parameters: {
        type: 'object',
        properties: { matterId: { type: 'string' }, additions: { type: 'array', items: { type: 'object' } }, updates: { type: 'array', items: { type: 'object' } } },
        required: ['matterId'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'court_monitoring_list',
      description: 'List scheduled court docket monitoring configurations.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'court_monitoring_save',
      description: 'Save a scheduled court docket monitoring configuration.',
      parameters: {
        type: 'object',
        properties: { matterId: { type: 'string' }, county: { type: 'string' }, causeNumber: { type: 'string' }, frequency: { type: 'string', enum: ['hourly', 'daily', 'weekly', 'manual'] }, notify: { type: 'boolean' } },
        required: ['matterId', 'county', 'causeNumber'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'court_monitoring_remove',
      description: 'Remove a scheduled court docket monitoring configuration.',
      parameters: {
        type: 'object',
        properties: { id: { type: 'string' } },
        required: ['id'],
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
    case 'court_parties_apply': return ctx.applyParties(args || {})
    case 'court_monitoring_list': return ctx.listMonitoring()
    case 'court_monitoring_save': return ctx.saveMonitoring(args || {})
    case 'court_monitoring_remove': return ctx.removeMonitoring(args?.id)
    default:
      throw Object.assign(new Error(`Unknown court tool: ${name}`), { code: 'UNKNOWN_TOOL' })
  }
}
