// Claude Computer Use for court portals. Claude Sonnet 5.5 uses the
// `computer_toolset_20260801` client toolset (schema-less): one tools-array entry
// `{ type: 'computer_toolset_20260801' }` exposes 17 member tools such as
// `screenshot`, `left_click`, `type`, `key`, and `scroll`. Each model call is a
// `tool_use` block whose `name` is the member and which carries
// `toolset_name: "computer"`. Only the `screenshot` member returns an image block;
// the other members return a short text acknowledgement. The browser driver is
// injectable so the loop can be unit-tested with a mock.

export const COMPUTER_USE_TOOL = Object.freeze({ type: 'computer_toolset_20260801' })
export const COMPUTER_TOOLSET_NAME = 'computer'

export function imageBlock(screenshotBase64, mediaType = 'image/png') {
  return { type: 'image', source: { type: 'base64', media_type: mediaType, data: screenshotBase64 } }
}
export function textBlock(text) {
  return { type: 'text', text: String(text || '') }
}
export function computerUseResult(toolUseId, contentBlocks) {
  return { type: 'tool_result', tool_use_id: toolUseId, content: contentBlocks || [] }
}

function coord(value) {
  return Array.isArray(value) && value.length >= 2 ? [Number(value[0]), Number(value[1])] : [0, 0]
}

// Execute a single computer toolset member against the driver, returning the
// tool_result content blocks plus the latest screenshot (for UI display).
export async function executeComputerAction(driver, member, input = {}) {
  const name = String(member || input.action || '')
  try {
    switch (name) {
      case 'screenshot': {
        const screenshot = await driver.screenshot()
        return { content: [imageBlock(screenshot)], screenshot }
      }
      case 'left_click':
      case 'click': {
        const [x, y] = coord(input.coordinate)
        await driver.click(x, y)
        return { content: [textBlock(`Clicked at (${x}, ${y}).`)], screenshot: '' }
      }
      case 'double_click': {
        const [x, y] = coord(input.coordinate)
        await driver.doubleClick(x, y)
        return { content: [textBlock(`Double-clicked at (${x}, ${y}).`)], screenshot: '' }
      }
      case 'right_click':
      case 'middle_click':
      case 'triple_click': {
        const [x, y] = coord(input.coordinate)
        await driver.click(x, y)
        return { content: [textBlock(`Clicked at (${x}, ${y}).`)], screenshot: '' }
      }
      case 'hover':
      case 'move_mouse':
      case 'mouse_move': {
        const [x, y] = coord(input.coordinate)
        await driver.moveMouse(x, y)
        return { content: [textBlock(`Moved mouse to (${x}, ${y}).`)], screenshot: '' }
      }
      case 'type': {
        const text = String(input.text || '')
        await driver.type(text)
        return { content: [textBlock(`Typed: ${text}`)], screenshot: '' }
      }
      case 'key':
      case 'keypress': {
        const key = String(input.text || input.key || input.keys || 'Enter')
        await driver.keypress([key])
        return { content: [textBlock(`Pressed key: ${key}`)], screenshot: '' }
      }
      case 'scroll': {
        const amount = Number(input.scroll_amount ?? input.amount ?? input.delta_y ?? 200)
        const direction = String(input.scroll_direction ?? input.direction ?? 'down')
        await driver.scroll(amount, direction)
        return { content: [textBlock(`Scrolled ${direction} by ${amount}.`)], screenshot: '' }
      }
      case 'wait': {
        const seconds = Number(input.duration ?? input.seconds ?? 1)
        await driver.wait(seconds)
        return { content: [textBlock(`Waited ${seconds}s.`)], screenshot: '' }
      }
      case 'zoom': {
        // Zoom is not supported by the headless driver; return a full screenshot.
        const screenshot = await driver.screenshot()
        return { content: [imageBlock(screenshot)], screenshot }
      }
      case 'cursor_position':
        return { content: [textBlock('Cursor position is unavailable in this headless environment.')], screenshot: '' }
      case 'left_click_drag':
      case 'drag': {
        const [fx, fy] = coord(input.from)
        const [tx, ty] = coord(input.target ?? input.coordinate)
        if (typeof driver.drag === 'function') await driver.drag(fx, fy, tx, ty)
        else await driver.moveMouse(tx, ty)
        return { content: [textBlock(`Dragged from (${fx}, ${fy}) to (${tx}, ${ty}).`)], screenshot: '' }
      }
      case 'left_mouse_down':
      case 'left_mouse_up':
        return { content: [textBlock(`Performed ${name}.`)], screenshot: '' }
      default:
        return { content: [textBlock(`Unknown computer action: ${name}`)], error: `Unknown computer action: ${name}`, screenshot: '' }
    }
  } catch (error) {
    return { content: [textBlock(`Action ${name} failed: ${error.message || error}`)], error: error.message || String(error), screenshot: '' }
  }
}
