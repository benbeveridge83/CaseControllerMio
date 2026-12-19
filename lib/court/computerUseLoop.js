// Computer Use loop: Claude drives a browser (via the computer_20250124 tool) to
// complete a task, observing screenshots at each step. Domain restrictions and
// spending limits are enforced by the caller (driver allowlist + maxSteps/timeouts).

import { resolveConfig, assertConfidentiality, resolveAuth, buildAnthropicRequest, parseAnthropicResponse } from '../paralegal/providers.js'
import { COMPUTER_USE_TOOL, executeComputerAction, computerUseResult } from './computerUse.js'

const COMPUTER_SYSTEM = [
  'You are operating a web browser on behalf of a paralegal to retrieve public court docket information.',
  'Observe each screenshot, then issue one computer action (click, type, keypress, scroll, double_click, move_mouse, wait, or screenshot).',
  'To type into a field, first click it, then use the type action, then keypress Enter if needed.',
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
    steps.push({ step, action: parsed.toolCalls[0]?.input?.action || 'reply', text: parsed.text })
    if (typeof onStep === 'function') onStep({ step, action: parsed.toolCalls[0]?.input?.action || 'reply', text: parsed.text })

    const assistantContent = []
    if (parsed.text) assistantContent.push({ type: 'text', text: parsed.text })
    for (const call of parsed.toolCalls) assistantContent.push({ type: 'tool_use', id: call.id, name: call.name, input: call.input })
    if (assistantContent.length) messages.push({ role: 'assistant', content: assistantContent })

    if (!parsed.toolCalls.length) {
      return { text: parsed.text, steps, lastScreenshot, done: true }
    }

    const toolResults = []
    for (const call of parsed.toolCalls) {
      if (call.name === 'computer') {
        const result = await executeComputerAction(driver, call.input)
        lastScreenshot = result.screenshot || lastScreenshot
        toolResults.push(computerUseResult(call.id, result.screenshot, { extra: result.error || '' }))
      } else {
        toolResults.push({ type: 'tool_result', tool_use_id: call.id, content: [{ type: 'text', text: `Unknown tool: ${call.name}` }] })
      }
    }
    messages.push({ role: 'user', content: toolResults })
  }

  return { text: 'Computer Use reached the step limit; the task may be incomplete.', steps, lastScreenshot, done: false }
}
