// Computer Use loop: Claude drives a browser (via the computer_toolset_20260801
// toolset) to complete a task, taking screenshots and acting at each step. Domain
// restrictions and spending limits are enforced by the caller (driver allowlist +
// maxSteps/timeouts).

import { resolveConfig, assertConfidentiality, resolveAuth, buildAnthropicRequest, parseAnthropicResponse } from '../paralegal/providers.js'
import { COMPUTER_USE_TOOL, executeComputerAction, computerUseResult } from './computerUse.js'

const COMPUTER_MEMBERS = new Set(['screenshot', 'left_click', 'right_click', 'middle_click', 'double_click', 'triple_click', 'hover', 'move_mouse', 'mouse_move', 'type', 'key', 'keypress', 'scroll', 'wait', 'zoom', 'cursor_position', 'left_click_drag', 'drag', 'left_mouse_down', 'left_mouse_up', 'click'])

const COMPUTER_SYSTEM = [
  'You are operating a web browser on behalf of a paralegal to retrieve public court docket information.',
  'Use the computer toolset: take a screenshot to observe the page, then act with left_click, type, key, or scroll, then take another screenshot to confirm the result.',
  'To enter text into a field: click the field first, then use type, then use key with "Enter" when needed.',
  'When the task is complete, reply with a concise summary and do not issue further computer actions.',
  'Never enter credentials, bypass CAPTCHAs, or submit payment without explicit human authorization.',
].join(' ')

export async function runComputerUseLoop({ task, driver, config, fetchImpl = fetch, onStep, maxSteps = 20, signal } = {}) {
  const cfg = assertConfidentiality(resolveConfig(config))
  const auth = await resolveAuth(cfg, { fetchImpl })
  if (auth.error || auth.mode === 'none') throw Object.assign(new Error(auth.error || 'The AI provider is not configured for this environment.'), { statusCode: 503 })

  const tools = [COMPUTER_USE_TOOL]
  const messages = [{ role: 'user', content: String(task || '').trim() }]
  const steps = []
  let lastScreenshot = ''

  for (let step = 0; step < maxSteps; step++) {
    if (signal?.aborted) throw Object.assign(new Error('Cancelled.'), { code: 'CANCELLED', statusCode: 499 })
    const { url, headers, body } = buildAnthropicRequest({ config: cfg, auth, system: COMPUTER_SYSTEM, messages, tools, maxTokens: cfg.maxTokens })
    const response = await fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(cfg.timeoutMs)]) })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw Object.assign(new Error(data?.error?.message || `Provider returned ${response.status || 'unknown'}.`), { statusCode: 502 })

    const parsed = parseAnthropicResponse(data)
    const firstCall = parsed.toolCalls[0]
    steps.push({ step, action: firstCall?.name || 'reply', text: parsed.text })
    if (typeof onStep === 'function') onStep({ step, action: firstCall?.name || 'reply', text: parsed.text })

    const assistantContent = []
    if (parsed.text) assistantContent.push({ type: 'text', text: parsed.text })
    for (const call of parsed.toolCalls) {
      const block = { type: 'tool_use', id: call.id, name: call.name, input: call.input }
      if (call.toolset_name) block.toolset_name = call.toolset_name
      assistantContent.push(block)
    }
    if (assistantContent.length) messages.push({ role: 'assistant', content: assistantContent })

    if (!parsed.toolCalls.length) {
      return { text: parsed.text, steps, lastScreenshot, done: true }
    }

    const toolResults = []
    for (const call of parsed.toolCalls) {
      const isComputer = call.toolset_name === 'computer' || COMPUTER_MEMBERS.has(call.name)
      if (isComputer) {
        const result = await executeComputerAction(driver, call.name, call.input)
        if (result.screenshot) lastScreenshot = result.screenshot
        toolResults.push(computerUseResult(call.id, result.content))
      } else {
        toolResults.push({ type: 'tool_result', tool_use_id: call.id, content: [{ type: 'text', text: `Unknown tool: ${call.name}` }] })
      }
    }
    messages.push({ role: 'user', content: toolResults })
  }

  return { text: 'Computer Use reached the step limit; the task may be incomplete.', steps, lastScreenshot, done: false }
}
