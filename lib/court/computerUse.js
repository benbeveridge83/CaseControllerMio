// Claude Computer Use for court portals. The model drives a browser through the
// `computer_20250124` tool: screenshot, click, type, keypress, scroll, etc. Each
// action returns a fresh screenshot (base64 PNG) so the model can observe results.
// The browser driver is injectable so the loop can be unit-tested with a mock.

export const COMPUTER_USE_TOOL = Object.freeze({
  type: 'computer_20250124',
  name: 'computer',
  display_width_px: 1024,
  display_height_px: 768,
  display_number: 1,
})

export function computerUseResult(toolUseId, screenshotBase64, { mediaType = 'image/png', extra = '' } = {}) {
  const content = []
  if (screenshotBase64) content.push({ type: 'image', source: { type: 'base64', media_type: mediaType, data: screenshotBase64 } })
  if (extra) content.push({ type: 'text', text: extra })
  return { type: 'tool_result', tool_use_id: toolUseId, content }
}

// Execute a single computer action against the driver, returning a screenshot.
export async function executeComputerAction(driver, input = {}) {
  const action = String(input.action || '')
  try {
    switch (action) {
      case 'screenshot': return { screenshot: await driver.screenshot() }
      case 'click': {
        const [x, y] = input.coordinate || [0, 0]
        await driver.click(x, y)
        return { screenshot: await driver.screenshot() }
      }
      case 'type': {
        await driver.type(input.text || '')
        return { screenshot: await driver.screenshot() }
      }
      case 'keypress': {
        await driver.keypress(Array.isArray(input.keys) ? input.keys : [input.keys || 'Enter'])
        return { screenshot: await driver.screenshot() }
      }
      case 'scroll': {
        await driver.scroll(Number(input.scroll_amount) || 200, input.scroll_direction || 'down')
        return { screenshot: await driver.screenshot() }
      }
      case 'double_click': {
        const [x, y] = input.coordinate || [0, 0]
        await driver.doubleClick(x, y)
        return { screenshot: await driver.screenshot() }
      }
      case 'move_mouse': {
        const [x, y] = input.coordinate || [0, 0]
        await driver.moveMouse(x, y)
        return { screenshot: await driver.screenshot() }
      }
      case 'wait': {
        await driver.wait(Number(input.duration) || 1)
        return { screenshot: await driver.screenshot() }
      }
      default:
        return { screenshot: await driver.screenshot(), error: `Unknown computer action: ${action}` }
    }
  } catch (error) {
    return { screenshot: await driver.screenshot().catch(() => ''), error: error.message || String(error) }
  }
}
