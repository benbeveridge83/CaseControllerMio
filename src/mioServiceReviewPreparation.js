// Yield between batches so a large inbox does not block the review window.
export async function prepareServiceReviewRows(rows, hydrate, isCurrent) {
  const prepared = new Map()
  let started = performance.now()
  for (const row of rows) {
    if (!isCurrent()) return null
    prepared.set(row.id, { source: row, result: hydrate(row) })
    if (performance.now() - started < 8) continue
    await new Promise(resolve => setTimeout(resolve, 0))
    started = performance.now()
  }
  return isCurrent() ? prepared : null
}
