import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

// classify-brief: secure server-side Edge Function that retrieves the appellate
// opinion, classifies each challenged trial-court ruling with OpenAI, writes the
// results to mio_tames_brief_issues / _reviews, and records token/cost metrics.
// Auth: verify_jwt is enabled (valid Supabase JWT required). DB writes use the
// SUPABASE_SERVICE_ROLE_KEY secret. Duplicate reviews are skipped.

const MODEL = "gpt-4o-mini";
const INPUT_COST_PER_M = 0.15;
const OUTPUT_COST_PER_M = 0.60;
const SYSTEM = [
  'You classify Texas family-law appellate briefs for a legal-research database.',
  'The primary unit is one challenged trial-court ruling. Preserve the numbered issues mapping to each ruling.',
  'For each ruling output: issue_key (snake_case), brief_issue_reference, category, subcategory, challenged_ruling, trial_action (granted/denied/partial/other/unclear), appellate_disposition (affirmed/reversed/modified/partially_reversed/not_reached/waived/dismissed/unclear), disposition_detail, brief_pdf_pages (array of ints), opinion_reference.',
  'Also for each ruling a confidence object with these nine fields, each having level (green/yellow/orange/red), explanation, source: issue_identification, main_category, subcategory, challenged_ruling, trial_disposition, appellate_disposition, brief_opinion_match, issue_disposition_match, source_references.',
  'Distinguish the whole-appeal disposition from each individual ruling. Return JSON only with an issues array.'
].join(' ');

function cost(i, o) { return (i / 1_000_000) * INPUT_COST_PER_M + (o / 1_000_000) * OUTPUT_COST_PER_M; }

Deno.serve(async (req) => {
  const started = Date.now();
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
  let body; try { body = await req.json(); } catch { return json({ error: 'invalid json' }, 400); }
  const { media_version_id, opinion_id, docket_no, brief_text, brief_pdf_pages, run_id } = body || {};
  if (!media_version_id || !opinion_id || !docket_no) return json({ error: 'missing identifiers' }, 400);

  const openaiKey = Deno.env.get('OPENAI_API_KEY');
  if (!openaiKey) return json({ error: 'OPENAI_API_KEY not configured' }, 500);
  const supabase = createClient(Deno.env.get('SUPABASE_URL') || '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '', { auth: { persistSession: false } });

  // Prevent duplicate review.
  const { data: existing } = await supabase.from('mio_tames_brief_issue_reviews').select('review_status').eq('media_version_id', media_version_id).maybeSingle();
  if (existing?.review_status === 'complete') return json({ skipped: true, reason: 'already reviewed' });

  // Retrieve the opinion.
  const { data: opinion } = await supabase.from('mio_texas_opinions').select('title,court,decided_on,body').eq('id', opinion_id).maybeSingle();
  const opinionText = opinion?.body || '';

  // Brief text: caller-provided or indexed.
  let brief = String(brief_text || '');
  if (!brief.trim()) {
    const { data: pages } = await supabase.from('mio_tames_brief_pages').select('page_number,body').eq('media_version_id', media_version_id).order('page_number');
    if (pages?.length) brief = pages.map((p) => `[p.${p.page_number}] ${p.body}`).join('\n');
  }
  if (!brief.trim()) return json({ error: 'no brief text' }, 400);

  // Classify via OpenAI.
  const aiResp = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${openaiKey}` },
    body: JSON.stringify({ model: MODEL, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: JSON.stringify({ docket_no, brief: brief.slice(0, 50000), opinion: opinionText.slice(0, 50000) }) }], temperature: 0, response_format: { type: 'json_object' } })
  });
  const aiData = await aiResp.json();
  if (!aiResp.ok) return json({ error: aiData?.error?.message || `OpenAI ${aiResp.status}` }, 502);
  const text = aiData.choices?.[0]?.message?.content || '';
  const usage = aiData.usage || {};
  const inputTokens = Number(usage.prompt_tokens) || 0;
  const outputTokens = Number(usage.completion_tokens) || 0;
  const estCost = cost(inputTokens, outputTokens);

  let issues = []; try { issues = Array.isArray(JSON.parse(text).issues) ? JSON.parse(text).issues : []; } catch {}
  let written = 0;
  for (const issue of issues) {
    if (!issue?.issue_key || !issue?.category || !issue?.confidence) continue;
    const row = {
      media_version_id, opinion_id, docket_no,
      issue_key: String(issue.issue_key).toLowerCase().replace(/[^a-z0-9_-]/g, '_'),
      brief_issue_reference: issue.brief_issue_reference || '',
      category: issue.category, subcategory: issue.subcategory || '',
      challenged_ruling: issue.challenged_ruling || '',
      trial_action: issue.trial_action || 'unclear',
      appellate_disposition: issue.appellate_disposition || 'unclear',
      disposition_detail: issue.disposition_detail || '',
      brief_pdf_pages: Array.isArray(issue.brief_pdf_pages) ? issue.brief_pdf_pages.map(Number).filter(Number.isFinite) : (Array.isArray(brief_pdf_pages) ? brief_pdf_pages : []),
      opinion_reference: issue.opinion_reference || '',
      confidence: issue.confidence
    };
    const { error } = await supabase.from('mio_tames_brief_issues').upsert(row, { onConflict: 'media_version_id,opinion_id,issue_key' });
    if (!error) written++;
  }

  await supabase.from('mio_tames_brief_issue_reviews').upsert({ media_version_id, review_status: 'complete', review_note: `${written} ruling(s) classified by ${MODEL}.` }, { onConflict: 'media_version_id' });
  const latencyMs = Date.now() - started;
  if (run_id) await supabase.from('mio_tames_brief_run_item').upsert({ run_id, media_version_id, opinion_id, docket_no, status: 'completed', input_tokens: inputTokens, output_tokens: outputTokens, est_cost_usd: estCost, latency_ms: latencyMs }, { onConflict: 'run_id,media_version_id' });

  return json({ model: aiData.model || MODEL, input_tokens: inputTokens, output_tokens: outputTokens, cost: estCost, latency_ms: latencyMs, rulings: written });
});