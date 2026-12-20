const districtStarts = [1892,1892,1892,1893,1893,1907,1911,1911,1915,1923,1925,1963,1963,1967,2024]
const courtOpinion = /\b(?:memorandum opinion|opinion (?:delivered|filed|by|of the court)|delivered the opinion|per curiam|dissenting opinion|concurring opinion)\b/i
const partyCover = /\b(?:accepted\s+\d{2}-|filed\s+in\s+(?:the\s+)?(?:\d{1,2}(?:st|nd|rd|th)|supreme)\s+court|(?:appellant|appellee|petitioner|respondent)[’']?s?\s+(?:(?:original|reply|opening|amended)\s+)?brief)\b/i

export function normalizeTexasOpinion(record, today = new Date().toISOString().slice(0,10)) {
  const code = String(record?.court || '')
  const district = Number(code.match(/^tx-(?:txctapp|coa-)([1-9]|1[0-5])[AB]?$/)?.[1]) || 0
  const supreme = ['tx-tex','tx-scotx'].includes(code)
  const criminal = ['tx-texcrimapp','tx-cca'].includes(code)
  if (!district && !supreme && !criminal) return null
  const start = supreme ? '1840-01-01' : criminal ? '1876-01-01' :
    district === 15 ? '2024-09-01' : `${districtStarts[district-1]}-01-01`
  const date = String(record.date || '')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < start || date > today) return null
  const parsed = new Date(date)
  if (Number.isNaN(+parsed) || parsed.toISOString().slice(0,10) !== date) return null

  const cluster = String(record.extra?.cluster_id || '')
  const sourceOpinion = String(record.extra?.cl_opinion_id || '')
  const type = String(record.extra?.opinion_type || '').trim()
  const title = String(record.title || '').trim()
  const body = String(record.text || '').replace(/\u0000/g,'').trim()
  if (record.doc_type !== 'opinion' || !/^\d+$/.test(cluster) || !/^\d+$/.test(sourceOpinion) ||
      !type || !title || body.length < 300 || body.length > 400_000) return null

  const front = body.slice(0, 1800).replace(/\s+/g,' ')
  if (partyCover.test(front) || !courtOpinion.test(front)) return null

  return {
    id:`cl-${sourceOpinion}`,
    court:supreme ? 'Supreme Court of Texas' : criminal ? 'Texas Court of Criminal Appeals' : `Texas Court of Appeals, District ${district}`,
    decided_on:date, title:title.slice(0,1000),
    citation:String(record.citation || '').trim().slice(0,250) || null,
    source_url:`https://www.courtlistener.com/opinion/${cluster}/`,
    opinion_type:type.slice(0,80), body
  }
}
