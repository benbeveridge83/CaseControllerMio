// Argument-level DeepSeek batch worker for Texas appellate briefs.
//
// Unlike classify-appellate-briefs.mjs (which classifies whole "issues"), this
// worker classifies each distinct ARGUMENT and records, per argument: the trial
// ruling challenged, the requested relief, the ruling-level appellate disposition,
// the argument's TREATMENT (accepted/rejected on the merits, waived, moot, harmless,
// not reached, etc.), whether the court reviewed on the merits, and the argument's
// decisional effect. Results are STAGED as candidates (verification_status='candidate')
// for independent validation — it never overwrites issue-level classifications.
//
// Usage:
//   node scripts/classify-arguments-deepseek.mjs [--limit N] [--scope "..."] [--dry-run] [--concurrency N]
// Env:
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY           (required)
//   DEEPSEEK_API_KEY (direct) or AI_GATEWAY_API_KEY   (gateway)
//   DEEPSEEK_MODEL, DEEPSEEK_INPUT_COST_PER_M, DEEPSEEK_OUTPUT_COST_PER_M
import { createClient } from '@supabase/supabase-js'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'

const env = process.env
const args = process.argv.slice(2)
const flag = (n) => args.includes(n)
const numArg = (n, fb) => { const i = args.indexOf(n); const r = i >= 0 ? Number(args[i + 1]) : NaN; return Number.isFinite(r) ? r : fb }
const strArg = (n, fb) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : fb }

const DRY_RUN = flag('--dry-run')
const LIMIT = numArg('--limit', 10)
const CONCURRENCY = numArg('--concurrency', 3)
const SCOPE = strArg('--scope', 'argument classification')

const MODEL = env.DEEPSEEK_MODEL || 'deepseek-chat'
const GATEWAY_MODEL = `deepseek/${MODEL}`
const INPUT_COST_PER_M = Number(env.DEEPSEEK_INPUT_COST_PER_M || 0.27)
const OUTPUT_COST_PER_M = Number(env.DEEPSEEK_OUTPUT_COST_PER_M || 1.10)
const MAX_BRIEF_CHARS = 60000
const MAX_OPINION_CHARS = 50000
const MAX_PDF_PAGES = 40

const TREATMENTS = new Set([
  'accepted_on_merits', 'rejected_on_merits', 'partially_accepted_on_merits',
  'error_harmless', 'waived', 'inadequately_briefed', 'not_reached', 'moot',
  'jurisdictional_dismissal', 'not_addressed', 'other_procedural', 'unclear',
])
const MERITS_REVIEW = new Set(['yes', 'no', 'partial', 'unclear'])
const DECISIONAL_EFFECT = new Set(['dispositive_for_relief', 'dispositive_against_relief', 'alternative_support', 'harmless', 'none', 'unclear'])
const RULING_DISPOSITIONS = new Set(['affirmed', 'reversed', 'modified', 'partially_reversed', 'not_reached', 'waived', 'dismissed', 'vacated', 'unclear'])

function costUsd(inputTokens, outputTokens) {
  return (inputTokens / 1_000_000) * INPUT_COST_PER_M + (outputTokens / 1_000_000) * OUTPUT_COST_PER_M
}

function normWs(s) { return String(s ?? '').replace(/\s+/g, ' ').trim() }

// Vercel OIDC token reader: the AI Gateway can authenticate via a Vercel OIDC
// token (delivered in the x-vercel-oidc-token header inside Vercel functions, with
// a VERCEL_OIDC_TOKEN env fallback) instead of a static AI_GATEWAY_API_KEY.
const REQUEST_CONTEXT_SYMBOL = Symbol.for('@vercel/request-context')
function readVercelOidcToken(envObj = env) {
  try {
    const ctx = globalThis[REQUEST_CONTEXT_SYMBOL]?.get?.()
    const header = ctx?.headers?.['x-vercel-oidc-token']
    if (header) return String(header).trim()
  } catch { /* fall through to env fallback */ }
  return String(envObj.VERCEL_OIDC_TOKEN || '').trim()
}

async function requestModel({ system, user, maxTokens = 8000, fetchImpl = fetch }) {
  const directKey = String(env.DEEPSEEK_API_KEY || '').trim()
  let gatewayToken = String(env.AI_GATEWAY_API_KEY || '').trim()
  if (!gatewayToken) gatewayToken = readVercelOidcToken(env)
  if (!directKey && !gatewayToken) throw Object.assign(new Error('Set DEEPSEEK_API_KEY, AI_GATEWAY_API_KEY, or VERCEL_OIDC_TOKEN.'), { code: 'MODEL_NOT_CONFIGURED' })
  const useGateway = !directKey && !!gatewayToken
  const endpoint = useGateway ? 'https://ai-gateway.vercel.sh/v1/chat/completions' : 'https://api.deepseek.com/chat/completions'
  const headers = { 'content-type': 'application/json', Authorization: `Bearer ${useGateway ? gatewayToken : directKey}` }
  const body = { model: useGateway ? GATEWAY_MODEL : MODEL, messages: [{ role: 'system', content: system }, { role: 'user', content: user }], max_tokens: maxTokens, temperature: 0, response_format: { type: 'json_object' } }
  const response = await fetchImpl(endpoint, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(180_000) })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw Object.assign(new Error(`Model request failed (${response.status}): ${data?.error?.message || ''}`), { code: 'MODEL_REQUEST_FAILED', statusCode: 502 })
  const text = String(data?.choices?.[0]?.message?.content || '').trim()
  const usage = data?.usage || {}
  if (!text) throw Object.assign(new Error('Model returned no readable response.'), { code: 'MODEL_EMPTY_RESPONSE', statusCode: 502 })
  return { text, inputTokens: Number(usage.prompt_tokens) || 0, outputTokens: Number(usage.completion_tokens) || 0, model: data.model || body.model }
}

async function fetchPdf(sourceUrl) {
  const response = await fetch(sourceUrl, {
    headers: { 'User-Agent': 'CaseControllerMio/1.0 (legal-research)' },
    signal: AbortSignal.timeout(60_000),
  })
  if (!response.ok) throw Object.assign(new Error(`TAMES fetch failed (${response.status})`), { code: 'TAMES_FETCH_FAILED' })
  return response.arrayBuffer()
}

// Extract the argument-heavy content of the brief: first three pages (posture/issue
// statement) plus all argument/prayer pages, capped at MAX_PDF_PAGES.
async function extractPdfText(buffer, targetPages = [], maxPages = MAX_PDF_PAGES) {
  const doc = await getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, useSystemFonts: true }).promise
  const total = doc.numPages
  const wanted = new Set([1, 2, 3])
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

function validateArgument(a) {
  if (!a || typeof a !== 'object') return 'not an object'
  if (!a.argument_key || !/^[a-z0-9_-]+$/.test(a.argument_key)) return 'invalid argument_key'
  if (!String(a.argument_text || '').trim()) return 'missing argument_text'
  if (!String(a.trial_ruling || '').trim()) return 'missing trial_ruling'
  if (!String(a.relief_requested || '').trim()) return 'missing relief_requested'
  if (!RULING_DISPOSITIONS.has(a.ruling_appellate_disposition)) return `invalid ruling_appellate_disposition "${a.ruling_appellate_disposition}"`
  if (!TREATMENTS.has(a.treatment)) return `invalid treatment "${a.treatment}"`
  if (!MERITS_REVIEW.has(a.merits_review)) return `invalid merits_review "${a.merits_review}"`
  if (!DECISIONAL_EFFECT.has(a.decisional_effect)) return `invalid decisional_effect "${a.decisional_effect}"`
  return null
}

const SYSTEM = [
  'You are a precise legal analyst. You classify every ARGUMENT an appellant makes in a Texas appellate brief against the corresponding appellate court opinion.',
  'An "argument" is a distinct legal contention, often finer-grained than the brief\'s numbered "issues"; a single issue may contain several arguments. Preserve each distinct argument.',
  'For each argument output: argument_key (snake_case), brief_issue_label (the issue/section it appears under), argument_text (the argument as stated), legal_basis (statute/rule/case/doctrine), trial_ruling (the trial-court action challenged), relief_requested (what the appellant asks), ruling_appellate_disposition (affirmed/reversed/modified/partially_reversed/not_reached/waived/dismissed/vacated/unclear), treatment, merits_review, decisional_effect, explanation (one sentence citing the opinion), brief_pdf_pages (the [p.N] pages where the argument appears), brief_quote (VERBATIM quote from the brief stating the argument), opinion_quote (VERBATIM quote from the opinion stating the court\'s treatment).',
  'treatment is one of: accepted_on_merits, rejected_on_merits, partially_accepted_on_merits, error_harmless, waived, inadequately_briefed, not_reached, moot, jurisdictional_dismissal, not_addressed, other_procedural, unclear.',
  '  accepted_on_merits: court agreed on the merits. rejected_on_merits: court disagreed on the merits. partially_accepted_on_merits: court accepted part.',
  '  error_harmless: court found error but held it harmless. waived: argument not preserved. inadequately_briefed: court declined for inadequate briefing.',
  '  not_reached: court declined to reach (e.g. "we need not address"). moot: issue became moot. jurisdictional_dismissal: dismissed for lack of jurisdiction.',
  '  not_addressed: court affirmed/reversed without separately discussing this argument. other_procedural: other procedural disposition. unclear: cannot determine.',
  'merits_review is yes (decided on the merits), no (declined on procedural grounds), partial, or unclear.',
  'decisional_effect is how the argument\'s resolution affected the requested relief: dispositive_for_relief, dispositive_against_relief, alternative_support, harmless, none, or unclear.',
  'brief_quote and opinion_quote MUST be copied verbatim from the supplied text (never paraphrase inside quotes).',
  'Return STRICT JSON only: {"arguments":[...]}. Never invent an argument absent from the brief.',
].join(' ')

async function loadQueue(db, limit) {
  const { data, error } = await db.rpc('mio_rank_eligible_briefs', { p_limit: limit })
  if (error) throw Object.assign(new Error(`Ranking query failed: ${error.message}`), { code: 'RANK_FAILED' })
  const rows = Array.isArray(data) ? data : []
  // Avoid re-processing briefs that already have argument-level results from a prior run.
  const { data: prior } = await db.from('mio_tames_brief_arguments').select('media_version_id')
  const doneSet = new Set((prior || []).map((r) => r.media_version_id))
  return rows.filter((b) => !doneSet.has(b.media_version_id))
}

const INTENDED_SUPABASE_HOST = 'vnnkxqpyndidnjbrbywz.supabase.co'

async function main() {
  const url = env.SUPABASE_URL
  const key = env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.')
  const host = new URL(url).hostname
  if (host !== INTENDED_SUPABASE_HOST) {
    throw new Error(`SUPABASE_URL host "${host}" does not match intended database "${INTENDED_SUPABASE_HOST}".`)
  }
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })

  const queue = await loadQueue(db, LIMIT)
  if (!queue.length) { console.log('No eligible briefs to process.'); return }
  console.log(`Queue: ${queue.length} briefs (limit ${LIMIT}, concurrency ${CONCURRENCY}, scope "${SCOPE}").`)

  const { data: runRow, error: runError } = await db.from('mio_tames_brief_argument_run')
    .insert({ status: 'running', scope: SCOPE, model: env.DEEPSEEK_API_KEY ? MODEL : GATEWAY_MODEL, max_est_cost_usd: 0 })
    .select('id').single()
  if (runError) throw runError
  const runId = runRow.id
  console.log(`Run ${runId}.`)

  let completed = 0, failed = 0, skipped = 0, totalArgs = 0
  let tokensIn = 0, tokensOut = 0, costTotal = 0
  const started = Date.now()

  async function processItem(item) {
    await db.from('mio_tames_brief_argument_item').upsert({
      run_id: runId, media_version_id: item.media_version_id, docket_no: item.docket_no,
      opinion_id: item.opinion_id, source_kind: 'live_review', source_url: item.source_url || '',
      expected_sha256: item.sha256 || null, expected_page_count: item.page_count || null,
      prior_rulings: [], status: 'processing', attempts: 1,
    }, { onConflict: 'run_id,media_version_id' })

    try {
      let briefText = ''
      const { data: indexed, error: indexedError } = await db.from('mio_tames_brief_pages').select('page_number,body').eq('media_version_id', item.media_version_id).order('page_number')
      if (!indexedError && indexed?.length) briefText = indexed.map((p) => `[p.${p.page_number}]\n${p.body}`).join('\n\n')

      if (!briefText && item.source_url) {
        const buffer = await fetchPdf(item.source_url)
        const targets = [...(item.argument_heading_pages || []), ...(item.issue_heading_pages || []), ...(item.prayer_heading_pages || [])]
        briefText = await extractPdfText(buffer, targets)
      }
      if (!briefText?.trim()) {
        await db.from('mio_tames_brief_argument_item').update({ status: 'skipped', error: 'no text (indexed or retrievable)' }).eq('run_id', runId).eq('media_version_id', item.media_version_id)
        skipped++
        return
      }
      briefText = briefText.slice(0, MAX_BRIEF_CHARS)

      let opinionText = '', opinionTitle = '', opinionCourt = '', opinionDecided = null
      if (item.opinion_id) {
        const { data: op, error: opError } = await db.from('mio_texas_opinions').select('title,court,decided_on,body').eq('id', item.opinion_id).maybeSingle()
        if (!opError && op) { opinionText = op.body || ''; opinionTitle = op.title; opinionCourt = op.court; opinionDecided = op.decided_on }
      }
      if (!opinionText.trim()) {
        await db.from('mio_tames_brief_argument_item').update({ status: 'skipped', error: 'no opinion text' }).eq('run_id', runId).eq('media_version_id', item.media_version_id)
        skipped++
        return
      }
      opinionText = opinionText.slice(0, MAX_OPINION_CHARS)

      if (DRY_RUN) {
        console.log(`[dry-run] ${item.docket_no} brief=${briefText.length} opinion=${opinionText.length}`)
        await db.from('mio_tames_brief_argument_item').update({ status: 'candidate', brief_chars: briefText.length, opinion_chars: opinionText.length, latency_ms: 0, coverage_note: 'dry-run (no model call)' }).eq('run_id', runId).eq('media_version_id', item.media_version_id)
        completed++
        return
      }

      const user = JSON.stringify({ docket_no: item.docket_no, brief_event: item.event, brief_party: item.party, opinion: { title: opinionTitle, court: opinionCourt, decided_on: opinionDecided, body: opinionText }, brief: briefText })

      const startedItem = Date.now()
      const { text, inputTokens, outputTokens } = await requestModel({ system: SYSTEM, user, maxTokens: 8000 })
      const latencyMs = Date.now() - startedItem

      const parsed = extractJson(text)
      const args_ = Array.isArray(parsed?.arguments) ? parsed.arguments : []
      if (!args_.length) throw Object.assign(new Error('Model returned no arguments array'), { code: 'MODEL_BAD_SCHEMA' })

      const briefNorm = normWs(briefText)
      const opinionNorm = normWs(opinionText)
      let written = 0, validQuoteArgs = 0
      for (const a of args_) {
        const problem = validateArgument(a)
        if (problem) { console.warn(`[skip argument] ${item.docket_no}: ${problem}`); continue }
        const briefQuote = String(a.brief_quote || '').trim()
        const opinionQuote = String(a.opinion_quote || '').trim()
        const briefQuoteValid = briefQuote.length >= 12 && briefNorm.includes(normWs(briefQuote))
        const opinionQuoteValid = opinionQuote.length >= 12 && opinionNorm.includes(normWs(opinionQuote))
        if (briefQuoteValid && opinionQuoteValid) validQuoteArgs++
        const row = {
          run_id: runId, media_version_id: item.media_version_id,
          argument_key: a.argument_key, existing_ruling_keys: [],
          brief_issue_label: a.brief_issue_label || null,
          argument_text: a.argument_text, legal_basis: a.legal_basis || '',
          trial_ruling: a.trial_ruling, relief_requested: a.relief_requested,
          ruling_appellate_disposition: a.ruling_appellate_disposition,
          treatment: a.treatment, merits_review: a.merits_review, decisional_effect: a.decisional_effect,
          explanation: a.explanation || '',
          brief_pdf_pages: (Array.isArray(a.brief_pdf_pages) ? a.brief_pdf_pages.map(Number).filter((n) => Number.isFinite(n) && n >= 1 && (!item.page_count || n <= item.page_count)) : []),
          brief_quote: briefQuote || null, opinion_quote: opinionQuote || null,
          brief_quote_valid: briefQuoteValid, opinion_quote_valid: opinionQuoteValid,
          confidence: (briefQuoteValid && opinionQuoteValid) ? 'yellow' : 'orange',
          verification_status: 'candidate',
        }
        const { error: argErr } = await db.from('mio_tames_brief_arguments').upsert(row, { onConflict: 'run_id,media_version_id,argument_key' })
        if (argErr) throw argErr
        written++
      }
      totalArgs += written
      tokensIn += inputTokens; tokensOut += outputTokens; costTotal += costUsd(inputTokens, outputTokens); completed++

      const coverage = written ? `${validQuoteArgs}/${written} arguments with both quotes verbatim` : 'no valid arguments'
      await db.from('mio_tames_brief_argument_item').update({
        status: 'candidate', input_tokens: inputTokens, output_tokens: outputTokens,
        est_cost_usd: costUsd(inputTokens, outputTokens), latency_ms: latencyMs,
        brief_chars: briefText.length, opinion_chars: opinionText.length,
        coverage_note: coverage, error: null,
      }).eq('run_id', runId).eq('media_version_id', item.media_version_id)

      const elapsedSec = (Date.now() - started) / 1000
      const rate = completed / Math.max(elapsedSec, 1)
      const remaining = Math.max(queue.length - completed - failed - skipped, 0)
      console.log(`[done] ${item.docket_no} -> ${written} arguments | ${completed}/${queue.length} | ~${(remaining / Math.max(rate, 1e-9)).toFixed(0)}s left | $${costTotal.toFixed(4)}`)
    } catch (error) {
      failed++
      console.warn(`[fail] ${item.docket_no}: ${error.message}`)
      await db.from('mio_tames_brief_argument_item').update({ status: 'failed', error: String(error.message || error).slice(0, 2000) }).eq('run_id', runId).eq('media_version_id', item.media_version_id)
    }
  }

  async function worker() { while (queue.length) await processItem(queue.shift()) }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker))

  const elapsedMs = Date.now() - started
  await db.from('mio_tames_brief_argument_run').update({
    status: failed && !completed ? 'failed' : 'completed', finished_at: new Date().toISOString(),
    max_est_cost_usd: costTotal,
    notes: `${completed} completed, ${failed} failed, ${skipped} skipped; ${totalArgs} arguments; $${costTotal.toFixed(4)}.`,
  }).eq('id', runId)

  console.log(`\nRun ${runId}: ${completed} completed, ${failed} failed, ${skipped} skipped (${(elapsedMs / 1000).toFixed(1)}s).`)
  console.log(`${totalArgs} arguments. Tokens in/out: ${tokensIn}/${tokensOut}. Est cost: $${costTotal.toFixed(4)}.`)
}

main().catch((error) => { console.error(error); process.exitCode = 1 })





