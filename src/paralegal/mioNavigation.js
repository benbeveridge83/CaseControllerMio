// Frontend navigation bus for the Paralegal panel.
//
// App.jsx registers its real navigation handlers (setPage, matter dashboards,
// tab/filter state, current-page readers) here. The floating Paralegal panel
// executes the agent's client-side navigation tools against these handlers,
// reusing Mio's existing navigation and authorization instead of screenshot
// clicking. This keeps navigation logic in one place and out of React props.

let handlers = null

export function registerMioNavigation(nextHandlers) {
  handlers = nextHandlers && typeof nextHandlers === 'object' ? nextHandlers : null
}

export function mioNavigation() {
  return handlers
}

// Execute a client-side navigation tool call in the browser and return a
// serializable result for the agent loop. Never throws: errors are returned
// as { ok: false, error } so the model can adapt.
export async function executeNavigationTool(name, args = {}) {
  const nav = handlers
  if (!nav) return { ok: false, error: 'Mio navigation is not ready yet.' }
  try {
    const result = await nav.execute(name, args || {})
    return result && typeof result === 'object' ? result : { ok: true, result }
  } catch (error) {
    return { ok: false, error: error?.message || String(error) }
  }
}
