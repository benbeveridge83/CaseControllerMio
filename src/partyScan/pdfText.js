// Keep the line structure supplied by pdf.js. Joining every text item with a
// space turns captions and numbered party lists into one long paragraph, which
// defeats the line-oriented party and signature-block extractors.
export function pdfTextItemsToLines(items = []) {
  const lines = []
  let line = ''
  let lastY = null
  const flush = () => {
    if (line.trim()) lines.push(line.trim())
    line = ''
  }
  for (const item of items) {
    const y = Number(item?.transform?.[5])
    if (line && Number.isFinite(y) && lastY !== null && Math.abs(y - lastY) > 2) flush()
    const value = String(item?.str || '').trim()
    if (value) line += (line ? ' ' : '') + value
    if (item?.hasEOL) flush()
    lastY = Number.isFinite(y) ? y : null
  }
  flush()
  return lines.join('\n')
}
