// Unified, model-independent tool registry for the Paralegal agent.
//
// It merges the existing Need to Set / email / calendar tools and the Court
// Records tools into a single registry, and lets additional tools be registered
// at runtime without rebuilding the agent. Schemas use the OpenAI function-calling
// shape (which Claude, ChatGPT, and DeepSeek each accept with a thin mapping).

import { PARALEGAL_TOOL_SCHEMAS, dispatchParalegalTool } from './tools.js'
import { COURT_TOOL_SCHEMAS, dispatchCourtTool } from '../court/tools.js'
import { ONEDRIVE_TOOL_SCHEMAS, dispatchOneDriveTool } from './onedriveTools.js'
import { RECORDINGS_TOOL_SCHEMAS, dispatchRecordingTool } from '../recordings/tools.js'
import { NAVIGATION_TOOL_SCHEMAS, dispatchNavigationTool, CLIENT_SIDE_TOOL_NAMES } from './navigationTools.js'

export function createToolRegistry() {
  const tools = new Map()

  function register(schema, dispatch) {
    const name = schema?.function?.name || schema?.name
    if (!name) throw new Error('A tool schema must declare a name.')
    if (tools.has(name)) throw new Error(`Tool "${name}" is already registered.`)
    tools.set(name, { schema, dispatch })
  }

  // Seed with the existing tool families.
  for (const schema of PARALEGAL_TOOL_SCHEMAS) register(schema, dispatchParalegalTool)
  for (const schema of COURT_TOOL_SCHEMAS) register(schema, dispatchCourtTool)
  for (const schema of ONEDRIVE_TOOL_SCHEMAS) register(schema, dispatchOneDriveTool)
  for (const schema of RECORDINGS_TOOL_SCHEMAS) register(schema, dispatchRecordingTool)
  for (const schema of NAVIGATION_TOOL_SCHEMAS) register(schema, dispatchNavigationTool)

  function schemas() { return [...tools.values()].map((entry) => entry.schema) }
  function names() { return [...tools.keys()] }
  function has(name) { return tools.has(name) }
  function clientToolNames() { return CLIENT_SIDE_TOOL_NAMES }

  async function dispatch(name, args, ctx) {
    const entry = tools.get(name)
    if (!entry) throw Object.assign(new Error(`Unknown tool: ${name}`), { code: 'UNKNOWN_TOOL' })
    return entry.dispatch(name, args, ctx)
  }

  return Object.freeze({ register, schemas, names, has, dispatch, clientToolNames })
}

// A single shared registry instance for the default tool set.
export const defaultToolRegistry = createToolRegistry()
