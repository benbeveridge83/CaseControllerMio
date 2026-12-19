import test from 'node:test'
import assert from 'node:assert/strict'
import { executeComputerAction, computerUseResult, imageBlock, textBlock, COMPUTER_USE_TOOL } from '../lib/court/computerUse.js'
import { runComputerUseLoop } from '../lib/court/computerUseLoop.js'

function mockDriver(actions = []) {
  return {
    screenshot: async () => 'base64-screenshot',
    click: async (x, y) => actions.push(['click', x, y]),
    type: async (t) => actions.push(['type', t]),
    keypress: async (k) => actions.push(['keypress', k]),
    scroll: async (a, d) => actions.push(['scroll', a, d]),
    doubleClick: async (x, y) => actions.push(['doubleClick', x, y]),
    moveMouse: async (x, y) => actions.push(['moveMouse', x, y]),
    wait: async (s) => actions.push(['wait', s]),
  }
}

function jsonResponse(data, ok = true, status = 200) {
  return { ok, status, json: async () => data }
}

test('computer use tool is the computer_toolset_20260801 client toolset (schema-less)', () => {
  assert.equal(COMPUTER_USE_TOOL.type, 'computer_toolset_20260801')
  assert.equal(COMPUTER_USE_TOOL.name, undefined)
})

test('executeComputerAction routes each member to the driver', async () => {
  const actions = []
  const driver = mockDriver(actions)
  const click = await executeComputerAction(driver, 'left_click', { coordinate: [10, 20] })
  assert.deepEqual(actions[0], ['click', 10, 20])
  assert.equal(click.content[0].type, 'text')
  assert.match(click.content[0].text, /Clicked at \(10, 20\)/)

  await executeComputerAction(driver, 'type', { text: '12345' })
  assert.deepEqual(actions[1], ['type', '12345'])

  await executeComputerAction(driver, 'key', { text: 'Enter' })
  assert.deepEqual(actions[2], ['keypress', ['Enter']])

  await executeComputerAction(driver, 'scroll', { scroll_amount: 300, scroll_direction: 'down' })
  assert.deepEqual(actions[3], ['scroll', 300, 'down'])

  await executeComputerAction(driver, 'double_click', { coordinate: [1, 2] })
  assert.deepEqual(actions[4], ['doubleClick', 1, 2])
})

test('screenshot member returns an image block; other members return text', async () => {
  const driver = mockDriver()
  const shot = await executeComputerAction(driver, 'screenshot')
  assert.equal(shot.content[0].type, 'image')
  assert.equal(shot.content[0].source.data, 'base64-screenshot')
  assert.equal(shot.screenshot, 'base64-screenshot')

  const click = await executeComputerAction(driver, 'left_click', { coordinate: [1, 1] })
  assert.equal(click.screenshot, '')
  assert.equal(click.content[0].type, 'text')
})

test('computerUseResult embeds the content blocks as a tool_result', () => {
  const result = computerUseResult('tool-1', [imageBlock('AAAA')])
  assert.equal(result.type, 'tool_result')
  assert.equal(result.tool_use_id, 'tool-1')
  assert.equal(result.content[0].type, 'image')
  assert.equal(result.content[0].source.data, 'AAAA')

  const textResult = computerUseResult('tool-2', [textBlock('ok')])
  assert.equal(textResult.content[0].type, 'text')
  assert.equal(textResult.content[0].text, 'ok')
})

test('computer use loop drives the browser and returns a summary', async () => {
  const actions = []
  const driver = mockDriver(actions)
  const responses = [
    jsonResponse({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'c1', name: 'left_click', toolset_name: 'computer', input: { coordinate: [5, 5] } }], usage: { input_tokens: 5, output_tokens: 2 }, model: 'anthropic/claude-sonnet-5.5' }),
    jsonResponse({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Found 3 docket entries.' }], usage: { input_tokens: 5, output_tokens: 2 }, model: 'anthropic/claude-sonnet-5.5' }),
  ]
  let i = 0
  const fetchImpl = async () => responses[i++]
  const result = await runComputerUseLoop({ task: 'Open the synthetic court and search case 123', driver, fetchImpl, config: { env: { AI_GATEWAY_API_KEY: 'k', AI_ZERO_DATA_RETENTION: 'true' } } })
  assert.equal(result.done, true)
  assert.match(result.text, /3 docket entries/)
  assert.deepEqual(actions[0], ['click', 5, 5])
})

test('computer use loop requires a configured provider', async () => {
  await assert.rejects(
    runComputerUseLoop({ task: 'x', driver: mockDriver(), fetchImpl: async () => jsonResponse({}), config: { env: {} } }),
    /not configured/
  )
})
