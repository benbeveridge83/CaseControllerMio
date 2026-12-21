// Client-side navigation tools for the Paralegal agent.
//
// These tools drive Mio's existing UI (pages, matter/client dashboards, tabs,
// filters, search, new browser tabs) directly in the browser. They are NOT
// executed on the server: the agent loop pauses and returns them to the panel,
// which executes them against Mio's real navigation (setPage,
// openMatterTaskTemplates, hash routing) and reports the result back so the
// conversation continues. Direct application controls are preferred over
// screenshot-based clicking.

export const CLIENT_SIDE_TOOL_NAMES = new Set([
  'app_get_context',
  'app_navigate',
  'app_open_matter',
  'app_open_client',
  'app_select_tab',
  'app_search',
  'app_apply_filters',
  'app_open_new_tab',
])

export const NAVIGATION_TOOL_SCHEMAS = Object.freeze([
  {
    type: 'function',
    function: {
      name: 'app_get_context',
      description: "Read the page the user is currently viewing in Mio (current page, selected matter, active tab, and URL hash). Read-only; use before navigating so you don't lose the user's place.",
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'app_navigate',
      description: 'Navigate to an existing Mio page by name. Accepts an optional matterId to open that matter dashboard on the page, and an optional tab name to select.',
      parameters: {
        type: 'object',
        properties: {
          page: { type: 'string', description: 'Mio page name, e.g. matters, clients, tasks, billing, calendar, checklist, documents, settings, need_to_set.' },
          matterId: { type: 'string', description: 'Optional matter id to open its dashboard.' },
          tab: { type: 'string', description: 'Optional dashboard tab to select.' },
        },
        required: ['page'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'app_open_matter',
      description: 'Open a specific matter dashboard in Mio by matter id or name.',
      parameters: {
        type: 'object',
        properties: {
          matterId: { type: 'string', description: 'Matter id.' },
          name: { type: 'string', description: 'Matter name (used to look up the matter when matterId is unknown).' },
          tab: { type: 'string', description: 'Optional dashboard tab to select.' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'app_open_client',
      description: 'Open a client in Mio by client id or name (navigates to the Clients page and reports the matching client).',
      parameters: {
        type: 'object',
        properties: {
          clientId: { type: 'string', description: 'Client id.' },
          name: { type: 'string', description: 'Client name (used to look up the client when clientId is unknown).' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'app_select_tab',
      description: 'Select a tab on the current page or matter dashboard (e.g. matter_information, inventory, finances, litigation_tracks, requested_relief).',
      parameters: {
        type: 'object',
        properties: {
          tab: { type: 'string', description: 'Tab name to select.' },
        },
        required: ['tab'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'app_search',
      description: 'Search Mio records (matters or clients) by name, cause number, or email. Navigates to the matching page and returns the matches so you can act on them.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search text.' },
          scope: { type: 'string', enum: ['matters', 'clients', 'all'], description: 'What to search. Defaults to matters.' },
        },
        required: ['query'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'app_apply_filters',
      description: 'Apply a set of named filters to the current view (e.g. matter status, case status, event category). Best-effort: navigates to the page and records the filters; the agent should confirm with app_get_context.',
      parameters: {
        type: 'object',
        properties: {
          page: { type: 'string', description: 'Optional page to navigate to first.' },
          filters: { type: 'object', description: 'Filter name/value pairs, e.g. { matter_status: "active", case_status: "pending" }.' },
        },
        required: ['filters'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'app_open_new_tab',
      description: 'Open a Mio page (or a matter/client dashboard) in a new browser tab without leaving the current tab.',
      parameters: {
        type: 'object',
        properties: {
          page: { type: 'string', description: 'Mio page name.' },
          matterId: { type: 'string', description: 'Optional matter id to open its dashboard in the new tab.' },
          tab: { type: 'string', description: 'Optional dashboard tab.' },
        },
        required: ['page'],
        additionalProperties: false,
      },
    },
  },
])

// Stub dispatcher: navigation tools are intercepted by the agent loop and sent to
// the browser. If one ever reaches the server registry directly, fail clearly.
export async function dispatchNavigationTool(name) {
  throw Object.assign(new Error(`Tool "${name}" must be executed in the browser by the Paralegal panel.`), { code: 'CLIENT_SIDE_TOOL' })
}
