// Resumable DeepSeek batch worker for Texas appellate-brief challenged-ruling
// classification. Retrieves briefs directly from TAMES (no dependency on
// pre-indexed text), extracts the issues/argument/prayer sections, classifies each
// challenged trial-court ruling and its appellate disposition with all nine
// confidence fields, then discards the temporary PDF/text.
//
// Usage:
//   node scripts/classify-appellate-briefs.mjs [--limit N] [--dry-run] [--concurrency N]
// Env:
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY           (required)
//   DEEPSEEK_API_KEY  (direct) or AI_GATEWAY_API_KEY  (gateway)
//   DEEPSEEK_MODEL, DEEPSEEK_INPUT_COST_PER_M, DEEPSEEK_OUTPUT_COST_PER_M
import { createClient } from '@supabase/supabase-js'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'

const env = process.env
const args = process.argv.slice(2)
const flag = (n) => args.includes(n)
const numArg = (n, fb) => { const i = args.indexOf(n); const r = i >= 0 ? Number(args[i + 1]) : NaN; return Number.isFinite(r) ? r : fb }

const DRY_RUN = flag('--dry-run')
const LIMIT = numArg('--limit', 50)
const CONCURRENCY = numArg('--concurrency', 3) // respect TAMES access limit
const MODEL = env.DEEPSEEK_MODEL || 'deepseek-chat'
const GATEWAY_MODEL = `deepseek/${MODEL}`
const INPUT_COST_PER_M = Number(env.DEEPSEEK_INPUT_COST_PER_M || 0.27)
const OUTPUT_COST_PER_M = Number(env.DEEPSEEK_OUTPUT_COST_PER_M || 1.10)
const MAX_BRIEF_CHARS = 60000
const MAX_PDF_PAGES = 40

const REQUIRED_CONFIDENCE_FIELDS = [
  'issue_identification', 'main_category', 'subcategory', 'challenged_ruling',
  'trial_disposition', 'appellate_disposition', 'brief_opinion_match',
  'issue_disposition_match', 'source_references',
]
const CONFIDENCE_LEVELS = new Set(['green', 'yellow', 'orange', 'red'])
const TRIAL_ACTIONS = new Set(['granted', 'denied', 'partial', 'other', 'unclear'])
const APPELLATE_DISPOSITIONS = new Set(['affirmed', 'reversed', 'modified', 'partially_reversed', 'not_reached', 'waived', 'dismissed', 'unclear'])

function costUsd(inputTokens, outputTokens) {
  return (inputTokens / 1_000_000) * INPUT_COST_PER_M + (outputTokens / 1_000_000) * OUTPUT_COST_PER_M
}

async function requestModel({ system, user, maxTokens = 4000, jsonMode = true, fetchImpl = fetch }) {
  const directKey = String(env.DEEPSEEK_API_KEY || '').trim()
  const gatewayKey = String(env.AI_GATEWAY_API_KEY || '').trim()
  if (!directKey && !gatewayKey) throw Object.assign(new Error('Set DEEPSEEK_API_KEY or AI_GATEWAY_API_KEY.'), { code: 'MODEL_NOT_CONFIGURED' })
  const useGateway = !directKey && !!gatewayKey
  const endpoint = useGateway ? 'https://ai-gateway.vercel.sh/v1/chat/completions' : 'https://api.deepseek.com/chat/completions'
  const headers = { 'content-type': 'application/json', Authorization: `Bearer ${useGateway ? gatewayKey : directKey}` }
  const body = { model: useGateway ? GATEWAY_MODEL : MODEL, messages: [{ role: 'system', content: system }, { role: 'user', content: user }], max_tokens: maxTokens, temperature: 0 }
  if (jsonMode) body.response_format = { type: 'json_object' }
  const response = await fetchImpl(endpoint, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(120_000) })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw Object.assign(new Error(`Model request failed (${response.status}): ${data?.error?.message || ''}`), { code: 'MODEL_REQUEST_FAILED', statusCode: 502 })
  const text = String(data?.choices?.[0]?.message?.content || '').trim()
  const usage = data?.usage || {}
  const inputTokens = Number(usage.prompt_tokens) || 0
  const outputTokens = Number(usage.completion_tokens) || 0
  if (!text) throw Object.assign(new Error('Model returned no readable response.'), { code: 'MODEL_EMPTY_RESPONSE', statusCode: 502 })
  return { text, inputTokens, outputTokens, model: data.model || body.model }
}

async function fetchPdf(sourceUrl) {
  const response = await fetch(sourceUrl, {
    headers: { 'User-Agent': 'CaseControllerMio/1.0 (legal-research)' },
    signal: AbortSignal.timeout(60_000),
  })
  if (!response.ok) throw Object.assign(new Error(`TAMES fetch failed (${response.status})`), { code: 'TAMES_FETCH_FAILED' })
  return response.arrayBuffer()
}

async function extractPdfText(buffer, targetPages = [], maxPages = MAX_PDF_PAGES) {
  const doc = await getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, useSystemFonts: true }).promise
  const total = doc.numPages
  const wanted = new Set([1, 2, 3, Math.max(total - 2, 1)])
  for (const p of targetPages) { const n = Number(p); if (n >= 1 && n <= total) wanted.add(n) }
  let pages = [...wanted].sort((a, b) => a - b)
  if (pages.length > maxPages) pages = pages.slice(0, maxPages)
  const out = []
  for (const p of pages) {
    const page = await doc.getPage(p)
    const tc = await page.getTextContent()
    const text = (tc.items || []).map((it) => it.str || '').join(' ').replace(/\s+/g, ' ').trim()
    if (text) out.push(`[p.${p}]\n${text}`)
  }
  await doc.destroy().catch(() => {})
  return out.join('\n\n')
}

function extractJson(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fenced ? fenced[1] : text
  try { return JSON.parse(candidate) } catch {
    const start = candidate.indexOf('{')
    if (start < 0) return null
    let depth = 0
    for (let i = start; i < candidate.length; i++) {
      if (candidate[i] === '{') depth++
      else if (candidate[i] === '}') { depth--; if (depth === 0) { try { return JSON.parse(candidate.slice(start, i + 1)) } catch { return null } } }
    }
    return null
  }
}

function validateConfidence(confidence, issueKey) {
  if (!confidence || typeof confidence !== 'object') return `${issueKey}: missing confidence`
  for (const field of REQUIRED_CONFIDENCE_FIELDS) {
    const entry = confidence[field]
    if (!entry || typeof entry !== 'object') return `${issueKey}: ${field} missing`
    const level = String(entry.level || '')
    if (!CONFIDENCE_LEVELS.has(level)) return `${issueKey}: ${field} invalid level`
    if (level === 'green' && (!String(entry.explanation || '').trim() || !String(entry.source || '').trim())) return `${issueKey}: ${field} green needs explanation and source`
  }
  return null
}

function validateIssue(issue) {
  if (!issue || typeof issue !== 'object') return 'not an object'
  if (!issue.issue_key || !/^[a-z0-9_-]+$/.test(issue.issue_key)) return 'invalid issue_key'
  if (!issue.category || !issue.subcategory) return 'missing category/subcategory'
  if (!issue.challenged_ruling) return 'missing challenged_ruling'
  if (!TRIAL_ACTIONS.has(issue.trial_action)) return `invalid trial_action "${issue.trial_action}"`
  if (!APPELLATE_DISPOSITIONS.has(issue.appellate_disposition)) return `invalid appellate_disposition "${issue.appellate_disposition}"`
  if (!issue.disposition_detail) return 'missing disposition_detail'
  if (!Array.isArray(issue.brief_pdf_pages)) return 'brief_pdf_pages must be an array'
  return validateConfidence(issue.confidence, issue.issue_key)
}

async function loadQueue(db, limit) {
  const { data, error } = await db.rpc('mio_rank_eligible_briefs', { p_limit: limit })
  if (error) throw Object.assign(new Error(`Ranking query failed: ${error.message}`), { code: 'RANK_FAILED' })
  return Array.isArray(data) ? data : []
}
async function main() {
  const url = env.SUPABASE_URL
  const key = env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.')
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })

  const queue = await loadQueue(db, LIMIT)
  if (!queue.length) { console.log('No eligible briefs to process.'); return }
  console.log(`Queue: ${queue.length} briefs (limit ${LIMIT}, concurrency ${CONCURRENCY}).`)

  const { data: runRow, error: runError } = await db.from('mio_tames_brief_run').insert({ model: env.DEEPSEEK_API_KEY ? MODEL : GATEWAY_MODEL, total_items: queue.length }).select('id').single()
  if (runError) throw runError
  const runId = runRow.id

  let completed = 0, failed = 0, skipped = 0, totalRulings = 0
  let tokensIn = 0, tokensOut = 0, costTotal = 0
  const started = Date.now()

  async function processItem(item) {
    const itemKey = { run_id: runId, media_version_id: item.media_version_id }
    await db.from('mio_tames_brief_run_item').upsert({ ...itemKey, opinion_id: item.opinion_id, docket_no: item.docket_no, status: 'processing', attempts: 1 }, { onConflict: 'run_id,media_version_id' })
    try {
      let briefText = ''
      const { data: indexed, error: indexedError } = await db.from('mio_tames_brief_pages').select('page_number,body').eq('media_version_id', item.media_version_id).order('page_number')
      if (!indexedError && indexed?.length) briefText = indexed.map((p) => `[p.${p.page_number}]\n${p.body}`).join('\n\n')

      if (!briefText && item.source_url) {
        const buffer = await fetchPdf(item.source_url)
        const targets = [...(item.issue_heading_pages || []), ...(item.argument_heading_pages || []), ...(item.prayer_heading_pages || [])]
        briefText = await extractPdfText(buffer, targets)
      }
      if (!briefText?.trim()) {
        await db.from('mio_tames_brief_run_item').update({ status: 'skipped', error: 'no text (indexed or retrievable)' }).eq('run_id', runId).eq('media_version_id', item.media_version_id)
        skipped++
        return
      }
      briefText = briefText.slice(0, MAX_BRIEF_CHARS)

      let opinionText = '', opinionTitle = '', opinionCourt = '', opinionDecided = null
      if (item.opinion_id) {
        const { data: op, error: opError } = await db.from('mio_texas_opinions').select('title,court,decided_on,body').eq('id', item.opinion_id).maybeSingle()
        if (!opError && op) { opinionText = op.body || ''; opinionTitle = op.title; opinionCourt = op.court; opinionDecided = op.decided_on }
      }

      if (DRY_RUN) {
        console.log(`[dry-run] ${item.docket_no} brief=${briefText.length} opinion=${opinionText.length}`)
        await db.from('mio_tames_brief_run_item').update({ status: 'completed', latency_ms: 0 }).eq('run_id', runId).eq('media_version_id', item.media_version_id)
        completed++
        return
      }

      const system = [
        'You classify Texas family-law appellate briefs for a legal-research database.',
        'The primary unit is one challenged trial-court ruling. A brief may challenge several rulings; preserve the numbered issues mapping to each ruling.',
        'For each ruling output: category and subcategory (extend the taxonomy for new issues, e.g. Parentage), a description of the trial-court action, whether it was granted/denied/partial/other/unclear, and how the appellate court disposed of that particular ruling (affirmed/reversed/modified/partially_reversed/not_reached/waived/dismissed/unclear).',
        'Distinguish the whole-appeal disposition from each individual ruling; never assume a ruling was affirmed merely because the judgment was affirmed.',
        'Assign a confidence level (green/yellow/orange/red) with a short explanation and source to EVERY one of these nine fields for every ruling: issue_identification, main_category, subcategory, challenged_ruling, trial_disposition, appellate_disposition, brief_opinion_match, issue_disposition_match, source_references.',
        'Return JSON only with an issues array. Use only the supplied text; never invent rulings, pin cites, or page numbers.',
      ].join(' ')

      const user = JSON.stringify({ docket_no: item.docket_no, brief_event: item.event, brief_party: item.party, opinion: { title: opinionTitle, court: opinionCourt, decided_on: opinionDecided, body: opinionText.slice(0, 60000) }, brief: briefText })

      const startedItem = Date.now()
      const { text, inputTokens, outputTokens } = await requestModel({ system, user, maxTokens: 6000 })
      const latencyMs = Date.now() - startedItem

      const parsed = extractJson(text)
      const issues = Array.isArray(parsed?.issues) ? parsed.issues : []
      if (!issues.length) throw Object.assign(new Error('Model returned no issues array'), { code: 'MODEL_BAD_SCHEMA' })

      let written = 0
      for (const issue of issues) {
        const problem = validateIssue(issue)
        if (problem) { console.warn(`[skip issue] ${item.docket_no}: ${problem}`); continue }
        const row = {
          media_version_id: item.media_version_id, opinion_id: item.opinion_id, docket_no: item.docket_no,
          issue_key: issue.issue_key, brief_issue_reference: issue.brief_issue_reference || '',
          category: issue.category, subcategory: issue.subcategory, challenged_ruling: issue.challenged_ruling,
          trial_action: issue.trial_action, appellate_disposition: issue.appellate_disposition,
          disposition_detail: issue.disposition_detail,
          brief_pdf_pages: issue.brief_pdf_pages.map(Number).filter(Number.isFinite),
          opinion_reference: issue.opinion_reference || '', confidence: issue.confidence,
        }
        const { error: upsertError } = await db.from('mio_tames_brief_issues').upsert(row, { onConflict: 'media_version_id,opinion_id,issue_key' })
        if (upsertError) throw upsertError
        written++
      }
      totalRulings += written
      tokensIn += inputTokens; tokensOut += outputTokens; costTotal += costUsd(inputTokens, outputTokens); completed++

      await db.from('mio_tames_brief_run_item').update({ status: 'completed', input_tokens: inputTokens, output_tokens: outputTokens, est_cost_usd: costUsd(inputTokens, outputTokens), latency_ms: latencyMs, error: null }).eq('run_id', runId).eq('media_version_id', item.media_version_id)
      await db.from('mio_tames_brief_issue_reviews').upsert({ media_version_id: item.media_version_id, review_status: 'complete', review_note: `${written} challenged ruling(s) classified.` }, { onConflict: 'media_version_id' })

      const elapsedSec = (Date.now() - started) / 1000
      const rate = completed / Math.max(elapsedSec, 1)
      const remaining = Math.max(queue.length - completed - failed - skipped, 0)
      console.log(`[done] ${item.docket_no} -> ${written} rulings | ${completed}/${queue.length} | ${rate.toFixed(3)}/s | ~${(remaining / Math.max(rate, 1e-9)).toFixed(0)}s left | $${costTotal.toFixed(4)}`)
    } catch (error) {
      failed++
      console.warn(`[fail] ${item.docket_no}: ${error.message}`)
      await db.from('mio_tames_brief_run_item').update({ status: 'failed', error: String(error.message || error).slice(0, 2000), updated_at: new Date().toISOString() }).eq('run_id', runId).eq('media_version_id', item.media_version_id)
    }
  }

  async function worker() { while (queue.length) await processItem(queue.shift()) }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker))

  const elapsedMs = Date.now() - started
  await db.from('mio_tames_brief_run').update({ status: failed && !completed ? 'failed' : 'completed', finished_at: new Date().toISOString(), completed_items: completed, failed_items: failed, skipped_items: skipped, input_tokens: tokensIn, output_tokens: tokensOut, est_cost_usd: costTotal }).eq('id', runId)

  console.log(`\nRun ${runId}: ${completed} completed, ${failed} failed, ${skipped} skipped (${(elapsedMs / 1000).toFixed(1)}s).`)
  console.log(`${totalRulings} rulings. Tokens in/out: ${tokensIn}/${tokensOut}. Est cost: $${costTotal.toFixed(4)}.`)
}

main().catch((error) => { console.error(error); process.exitCode = 1 })