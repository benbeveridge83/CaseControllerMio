export const SIGNATURE_PAD_WIDTH = 640
export const SIGNATURE_PAD_HEIGHT = 200
export const MAX_SIGNATURE_STROKES = 40
export const MAX_SIGNATURE_POINTS = 1800
export const SIGNATURE_STROKE_WIDTH = 3

export function validSignatureDrawing(strokes) {
  if (!Array.isArray(strokes) || !strokes.length || strokes.length > MAX_SIGNATURE_STROKES) return false
  let points = 0
  let distance = 0
  for (const stroke of strokes) {
    if (!Array.isArray(stroke) || stroke.length < 2 || stroke.length % 2 !== 0) return false
    points += stroke.length / 2
    if (points > MAX_SIGNATURE_POINTS) return false
    for (let index = 0; index < stroke.length; index += 2) {
      const x = stroke[index]
      const y = stroke[index + 1]
      if (!Number.isInteger(x) || x < 0 || x > SIGNATURE_PAD_WIDTH ||
          !Number.isInteger(y) || y < 0 || y > SIGNATURE_PAD_HEIGHT) return false
      if (index) distance += Math.hypot(x - stroke[index - 2], y - stroke[index - 1])
    }
  }
  return distance >= 8
}

export function signatureDrawingBounds(strokes) {
  let left = SIGNATURE_PAD_WIDTH
  let top = SIGNATURE_PAD_HEIGHT
  let right = 0
  let bottom = 0
  for (const stroke of strokes) {
    for (let index = 0; index < stroke.length; index += 2) {
      left = Math.min(left, stroke[index])
      right = Math.max(right, stroke[index])
      top = Math.min(top, stroke[index + 1])
      bottom = Math.max(bottom, stroke[index + 1])
    }
  }
  const padding = SIGNATURE_STROKE_WIDTH
  return { x: left - padding, y: top - padding, width: right - left + padding * 2, height: bottom - top + padding * 2 }
}
