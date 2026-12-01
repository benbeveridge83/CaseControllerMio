// Synthetic implementation of the read-only SQL contract, for tests only.
export function chunkRows(rows, p, maxChars = 262144) {
  return rows.filter(row => row.user_id === p.p_user_id && p.p_keys.includes(row.key))
    .sort((a,b) => a.key.localeCompare(b.key)).map(row => {
      const raw = row.raw_value != null ? String(row.raw_value) : typeof row.json_value === 'string' ? row.json_value : JSON.stringify(row.json_value ?? null)
      const limit = Math.min(p.p_chunk_chars, Math.floor(maxChars / p.p_keys.length))
      const chars = /[\uD800-\uDBFF]/.test(raw) ? Array.from(raw) : raw
      const part = chars.slice(p.p_offset, p.p_offset + limit)
      const fragment = typeof part === 'string' ? part : part.join('')
      const next = p.p_offset + part.length
      return {key:row.key,raw_value:fragment,updated_at:row.updated_at,chunk_offset:p.p_offset,next_offset:next,total_chars:chars.length,complete:next===chars.length}
    })
}
