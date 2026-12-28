// Synthetic integration tests for the runtime-independent Bridge. Runs against
// mocks only — no network, no secrets, no live data. Run with Node's type
// stripping (Node >= 23), or after compiling the .ts bridge modules:
//   node --experimental-strip-types tests/bridge.integration.test.mjs

import assert from 'node:assert';
import { checkConfig, INTENDED_SUPABASE_HOST } from '../lib/bridge/config.ts';
import { normalizeText, mergeOcr } from '../lib/bridge/ocr.ts';
import { mockSupabase, mockDeepSeek, mockOcr } from '../lib/bridge/mocks.ts';
import { makeBridge } from '../lib/bridge/run.ts';
import { chunkDocument } from '../lib/bridge/chunk.ts';
import { conservativeDedup } from '../lib/bridge/dedup.ts';
import { validateQuotes } from '../lib/bridge/quote.ts';
import { DEFAULT_RETRY_POLICY, backoffDelayMs, shouldRetry } from '../lib/bridge/retry.ts';

const now = () => 1_700_000_000_000;
const digest = async (d) => Array.from(new Uint8Array(d)).reduce((s, b) => s + b.toString(16).padStart(2, '0'), '');
const noop = () => {};

function baseConfig(over = {}) {
  return {
    supabaseUrl: `https://${INTENDED_SUPABASE_HOST}`,
    hasSupabaseCredential: true,
    hasGatewayCredential: true,
    hasOcrService: true,
    intendedSupabaseHost: INTENDED_SUPABASE_HOST,
    model: 'deepseek/deepseek-v4.1-flash-1214',
    maxSourceChars: 400000,
    maxOutputTokens: 8000,
    reasoningEffort: 'low',
    ...over,
  };
}

function baseInput(over = {}) {
  return {
    jobId: 'j1', mediaVersionId: 'mv1', docketNo: '05-00-00001-CV', opinionId: 'cl-1',
    sourceUrl: 'https://search.txcourts.gov/brief.pdf', expectedSha256: null, expectedPageCount: null,
    priorRulings: [], model: 'deepseek/deepseek-v4.1-flash-1214',
    budget: { maxCostUsd: 1, maxTokens: 100000, maxChunks: 8, maxSeconds: 60 },
    ...over,
  };
}

// --- Fail-closed configuration ---
{
  assert.strictEqual(checkConfig(baseConfig()).ok, true, 'valid config passes');
  assert.strictEqual(checkConfig(baseConfig({ supabaseUrl: 'https://evil.supabase.co' })).error, 'DB_MISMATCH', 'wrong DB fails closed');
  assert.strictEqual(checkConfig(baseConfig({ hasSupabaseCredential: false })).error, 'MISSING_SUPABASE_CREDENTIAL', 'missing Supabase credential fails closed');
  assert.strictEqual(checkConfig(baseConfig({ hasGatewayCredential: false })).error, 'MISSING_GATEWAY_CREDENTIAL', 'missing gateway credential fails closed');
  assert.strictEqual(checkConfig(baseConfig({ supabaseUrl: 'not-a-url' })).error, 'INVALID_SUPABASE_URL', 'bad URL fails closed');
}

// --- OCR contract: page text, numbering, gaps ---
{
  const embedded = new Map([
    [1, '  page one has enough embedded text  '],
    [2, ''],
    [3, 'page three also has enough embedded text'],
  ]);
  const doc = mergeOcr(embedded, 4, { pages: { '2': 'ocr page two has enough recovered text', '4': 'ocr page four has enough recovered text' }, documentSha256: 'abc' }, digest);
  assert.strictEqual(doc.totalPages, 4, 'total pages preserved');
  assert.strictEqual(doc.gaps.length, 0, 'no gaps when all pages present');
  assert.strictEqual(doc.numbering, 'continuous', 'continuous numbering');
  assert.strictEqual(doc.pages.find((p) => p.pageNumber === 1).text, 'page one has enough embedded text', 'embedded text normalized');
  assert.strictEqual(doc.pages.find((p) => p.pageNumber === 2).source, 'ocr', 'OCR page marked as ocr');
  assert.deepStrictEqual(doc.blankPages, [], 'no blank pages after OCR');
  assert.strictEqual(normalizeText('  a\n b  '), 'a b', 'normalize collapses whitespace');

  const gapped = mergeOcr(new Map([[1, 'x'.repeat(30)]]), 3, { pages: {} }, digest);
  assert.deepStrictEqual(gapped.gaps, [2, 3], 'missing pages reported as gaps');
  assert.strictEqual(gapped.numbering, 'gapped', 'gapped numbering');

  // Negative case: text below the 20-character threshold is still marked blank.
  const short = mergeOcr(new Map([[1, 'too short']]), 1, { pages: {} }, digest);
  assert.deepStrictEqual(short.blankPages, [1], 'short text is still marked blank');

  // Gap vs blank: an absent page is a coverage gap; a present-but-empty page is blank.
  const gapVsBlank = mergeOcr(new Map([[1, 'page one has enough text'], [2, '']]), 3, { pages: {} }, digest);
  assert.deepStrictEqual(gapVsBlank.gaps, [3], 'page 3 has no source -> gap');
  assert.deepStrictEqual(gapVsBlank.blankPages, [2], 'page 2 present but empty -> blank, not gap');
}

// --- Dispatch to candidates + receipt ---
{
  const brief = new Map([[1, 'the trial court erred by granting summary judgment and abused its discretion']]);
  const supabase = mockSupabase({
    opinions: { 'cl-1': 'we affirm the judgment of the trial court' },
    validLinkages: new Set(['05-00-00001-CV:cl-1']),
    briefs: { 'https://search.txcourts.gov/brief.pdf': brief },
    briefPageCount: 1,
  });
  const model = mockDeepSeek({
    reply: () => JSON.stringify({ arguments: [
      { argument_key: 'sj_error', argument_text: 'the trial court erred by granting summary judgment', treatment: 'rejected_on_merits', ruling_appellate_disposition: 'affirmed', brief_quote: 'the trial court erred by granting summary judgment', brief_pdf_pages: [1], opinion_quote: 'we affirm the judgment' },
    ] }),
    tokens: { in: 100, out: 50 },
  });
  const bridge = makeBridge({ config: baseConfig(), supabase, model, ocr: mockOcr(), onProgress: noop, now, digest });
  const res = await bridge.run(baseInput(), { cancelled: false, throwIfCancelled() {} });
  assert.strictEqual(res.status, 'completed', 'normal job completes');
  assert.strictEqual(res.arguments.length, 1, 'one candidate dispatched');
  assert.strictEqual(res.arguments[0].verification_status, 'candidate', 'staged as candidate');
  assert.strictEqual(res.receipt.totalArguments, 1, 'receipt records argument count');
  assert.ok(res.receipt.inputTokens > 0 && res.receipt.estCostUsd > 0, 'receipt records tokens + cost');
}

// --- Budget exhaustion fails closed ---
{
  const supabase = mockSupabase({ opinions: { 'cl-1': 'we affirm' }, validLinkages: new Set(['05-00-00001-CV:cl-1']), briefs: { 'https://search.txcourts.gov/brief.pdf': new Map([[1, 'the trial court erred']]) }, briefPageCount: 1 });
  const model = mockDeepSeek({ reply: () => JSON.stringify({ arguments: [{ argument_key: 'a', argument_text: 'x', treatment: 'rejected_on_merits', ruling_appellate_disposition: 'affirmed' }] }), tokens: { in: 50000, out: 50000 } });
  const bridge = makeBridge({ config: baseConfig(), supabase, model, ocr: mockOcr(), onProgress: noop, now, digest });
  const res = await bridge.run(baseInput({ budget: { maxCostUsd: 1000, maxTokens: 100, maxChunks: 8, maxSeconds: 60 } }), { cancelled: false, throwIfCancelled() {} });
  assert.strictEqual(res.error.code, 'BUDGET_EXCEEDED', 'budget exhaustion fails closed');
}

// --- Cancellation fails closed ---
{
  const bridge = makeBridge({ config: baseConfig(), supabase: mockSupabase(), model: mockDeepSeek(), ocr: mockOcr(), onProgress: noop, now, digest });
  const res = await bridge.run(baseInput(), { cancelled: true, reason: 'stop', throwIfCancelled() { throw new Error('cancelled'); } });
  assert.strictEqual(res.error.code, 'CANCELLED', 'cancelled job reported');
}

// --- Wrong DB fails closed before any adapter call ---
{
  const supabase = mockSupabase();
  const bridge = makeBridge({ config: baseConfig({ supabaseUrl: 'https://other.supabase.co' }), supabase, model: mockDeepSeek(), ocr: mockOcr(), onProgress: noop, now, digest });
  const res = await bridge.run(baseInput(), { cancelled: false, throwIfCancelled() {} });
  assert.strictEqual(res.error.code, 'DB_MISMATCH', 'wrong DB fails closed');
  assert.strictEqual(supabase.calls.length, 0, 'no adapter call on config failure');
}

// --- Overlapping chunking + bounded processing beyond the source ceiling ---
{
  // Fitting success fixture: 10 pages fit within the 8-chunk budget at 1200
  // chars/chunk with a 2-page overlap (30 pages would exceed 8 chunks).
  const pages = [];
  for (let n = 1; n <= 10; n++) pages.push({ pageNumber: n, text: 'page ' + n + ' ' + 'word '.repeat(50), sha256: '', source: 'embedded' });
  const doc = { pages, totalPages: 10, blankPages: [], gaps: [], documentSha256: '', numbering: 'continuous' };
  const chunks = chunkDocument(doc, 1200, 2, 8);
  assert.ok(chunks.length > 1 && chunks.length <= 8, 'fitting fixture produces multiple chunks within budget');
  assert.ok(chunks[1].pages[0] <= chunks[0].pages[chunks[0].pages.length - 1], 'adjacent chunks overlap across the boundary');
  const boundary = chunks[0].pages[chunks[0].pages.length - 1];
  assert.ok(chunks[1].pages.includes(boundary), 'boundary page spans both chunks (boundary-spanning argument context preserved)');
  const noOverlap = chunkDocument(doc, 1200, 0, 8);
  assert.ok(noOverlap[1].pages[0] > noOverlap[0].pages[noOverlap[0].pages.length - 1], 'no overlap when overlapPages=0');
}

// --- Chunk budget boundary: exactly 7/8 chunks fit, 9 exceeds (no false coverage) ---
{
  // One page per chunk: each ~207-char page exceeds a 100-char chunk, so the
  // chunk count equals the page count. Oversized input must reject, never claim
  // false "complete" coverage of the unprocessed tail.
  const doc = (n) => ({
    pages: Array.from({ length: n }, (_, i) => ({ pageNumber: i + 1, text: 'x'.repeat(200), sha256: '', source: 'embedded' })),
    totalPages: n, blankPages: [], gaps: [], documentSha256: '', numbering: 'continuous',
  });
  assert.strictEqual(chunkDocument(doc(7), 100, 0, 8).length, 7, '7 chunks fit within an 8-chunk budget');
  assert.strictEqual(chunkDocument(doc(8), 100, 0, 8).length, 8, '8 chunks fit exactly at the budget');
  let msg = '';
  try { chunkDocument(doc(9), 100, 0, 8); } catch (e) { msg = String(e.message); }
  assert.ok(msg.includes('SOURCE_TOO_LARGE'), '9 chunks exceed the budget and are rejected');
  assert.ok(msg.includes('exceeds 8'), 'error reports the required chunk count');
  assert.ok(msg.includes('unprocessed pages: 9'), 'error reports explicit unprocessed coverage (page 9)');
}

// --- Conservative semantic deduplication ---
{
  const arg = (key, text, treatment) => ({
    argument_key: key, argument_text: text, treatment, ruling_appellate_disposition: 'affirmed',
    brief_pdf_pages: [1], existing_ruling_keys: [], brief_issue_label: '', legal_basis: '',
    trial_ruling: '', relief_requested: '', merits_review: 'yes', decisional_effect: 'none',
    explanation: '', brief_quote: null, opinion_quote: null, brief_quote_valid: false,
    opinion_quote_valid: false, confidence: 'orange', verification_status: 'candidate',
  });
  const res = conservativeDedup([
    arg('a', 'the trial court erred by granting summary judgment on limitations', 'rejected_on_merits'),
    arg('b', 'the trial court erred by granting summary judgment on limitations', 'rejected_on_merits'),
    arg('c', 'the trial court erred by denying the motion for new trial', 'rejected_on_merits'),
    arg('d', 'the trial court erred by granting summary judgment on limitations', 'accepted_on_merits'),
  ]);
  assert.strictEqual(res.kept.length, 3, 'near-duplicates merged; distinct preserved');
  assert.strictEqual(res.mergedCount, 1, 'exactly one merge');
  assert.ok(res.kept.some((x) => x.treatment === 'accepted_on_merits'), 'different treatment is never merged');
}

// --- Jaccard false positive (conservative gate) ---
{
  const arg = (key, decisional_effect) => ({
    argument_key: key, argument_text: 'the trial court erred by granting summary judgment on limitations',
    treatment: 'rejected_on_merits', ruling_appellate_disposition: 'affirmed',
    merits_review: 'yes', decisional_effect,
    brief_pdf_pages: [1], existing_ruling_keys: [], brief_issue_label: '', legal_basis: '',
    trial_ruling: '', relief_requested: '', explanation: '', brief_quote: null, opinion_quote: null,
    brief_quote_valid: false, opinion_quote_valid: false, confidence: 'orange', verification_status: 'candidate',
  });
  // Identical text + treatment, but different decisional_effect -> must NOT merge.
  const res = conservativeDedup([arg('a', 'dispositive_against_relief'), arg('b', 'harmless')]);
  assert.strictEqual(res.kept.length, 2, 'identical text but different decisional_effect is not merged');
}

// --- Quote validation against originating pages/chunks (incl. OCR) ---
{
  const doc = {
    pages: [
      { pageNumber: 1, text: 'this is the actual argument text on page one', sha256: '', source: 'embedded' },
      { pageNumber: 2, text: 'ocr extracted text on page two', sha256: '', source: 'ocr' },
      { pageNumber: 3, text: 'unrelated page three text', sha256: '', source: 'embedded' },
    ],
    totalPages: 3, blankPages: [], gaps: [], documentSha256: '', numbering: 'continuous',
  };
  const arg = (over) => ({
    argument_key: 'a', existing_ruling_keys: [], brief_issue_label: '', argument_text: 'x',
    legal_basis: '', trial_ruling: '', relief_requested: '', ruling_appellate_disposition: 'affirmed',
    treatment: 'rejected_on_merits', merits_review: 'yes', decisional_effect: 'none', explanation: '',
    brief_pdf_pages: [1], brief_quote: 'actual argument text on page one', opinion_quote: 'the court affirmed the judgment',
    brief_quote_valid: false, opinion_quote_valid: false, confidence: 'orange', verification_status: 'candidate',
    ...over,
  });
  assert.strictEqual(validateQuotes(arg(), doc, 'the court affirmed the judgment').brief_quote_valid, true, 'matches originating page');
  assert.strictEqual(validateQuotes(arg({ brief_pdf_pages: [3] }), doc, 'the court affirmed the judgment').brief_quote_valid, false, 'must match the cited page, not any page');
  assert.strictEqual(validateQuotes(arg({ brief_pdf_pages: [], brief_quote: 'ocr extracted text on page two' }), doc, 'the court affirmed the judgment', [2]).brief_quote_valid, true, 'chunk fallback validates against OCR page');
}

// --- Incomplete OCR: present-but-empty page stays blank, never a gap ---
{
  const doc = mergeOcr(new Map([[1, 'one ' + 'x'.repeat(40)], [2, ''], [3, '']]), 3, { pages: { '2': 'ocr two ' + 'y'.repeat(40) } }, digest);
  assert.deepStrictEqual(doc.gaps, [], 'a page the embedded map provides is never a gap');
  assert.deepStrictEqual(doc.blankPages, [3], 'unOCRable page still blank');
  assert.strictEqual(doc.numbering, 'continuous', 'no absent pages -> continuous numbering');
}

// --- Partial coverage (blank page after incomplete OCR) ---
{
  const brief = new Map([[1, 'page one text with enough characters for coverage'], [2, ''], [3, '']]);
  const supabase = mockSupabase({ opinions: { 'cl-1': 'we affirm' }, validLinkages: new Set(['05-00-00001-CV:cl-1']), briefs: { 'https://search.txcourts.gov/brief.pdf': brief }, briefPageCount: 3 });
  const ocr = mockOcr({ pages: { '2': 'ocr page two text with enough characters' } }); // page 3 missing
  const model = mockDeepSeek({ reply: () => JSON.stringify({ arguments: [] }) });
  const bridge = makeBridge({ config: baseConfig(), supabase, model, ocr, onProgress: noop, now, digest });
  const res = await bridge.run(baseInput(), { cancelled: false, throwIfCancelled() {} });
  assert.strictEqual(res.status, 'partial', 'incomplete OCR coverage -> partial');
}

// --- Interruption (model throws mid-run) ---
{
  let calls = 0;
  const model = {
    async chat(system, input, signal) {
      signal.throwIfCancelled();
      calls++;
      if (calls === 1) throw new Error('interrupted mid-run');
      return { text: JSON.stringify({ arguments: [] }), inputTokens: 0, outputTokens: 0 };
    },
  };
  const bridge = makeBridge({ config: baseConfig(), supabase: mockSupabase({ opinions: { 'cl-1': 'opinion' }, validLinkages: new Set(['05-00-00001-CV:cl-1']), briefs: { 'https://search.txcourts.gov/brief.pdf': new Map([[1, 'text with enough characters']]) }, briefPageCount: 1 }), model, ocr: mockOcr(), onProgress: noop, now, digest });
  const res = await bridge.run(baseInput(), { cancelled: false, throwIfCancelled() {} });
  assert.strictEqual(res.error.code, 'MODEL_FAILED', 'interruption reported');
  assert.strictEqual(res.error.retryable, true, 'interruption retryable');
}

// --- Independent review: adds missed arguments + excludes unsupported claims ---
{
  const brief = new Map([[1, 'the trial court erred by granting summary judgment and abused its discretion']]);
  const supabase = mockSupabase({
    opinions: { 'cl-1': 'we affirm the judgment' },
    validLinkages: new Set(['05-00-00001-CV:cl-1']),
    briefs: { 'https://search.txcourts.gov/brief.pdf': brief },
    briefPageCount: 1,
  });
  const a = (key, text) => ({ argument_key: key, argument_text: text, treatment: 'rejected_on_merits', ruling_appellate_disposition: 'affirmed', brief_quote: text, brief_pdf_pages: [1], opinion_quote: 'we affirm the judgment' });
  const model = {
    async chat(system, input, signal) {
      signal.throwIfCancelled();
      if (system.includes('re-audit')) {
        // Review: keep 'sj', add missed 'abuse', move unsupported to excluded_keys.
        return { text: JSON.stringify({ arguments: [a('sj', 'the trial court erred by granting summary judgment'), a('abuse', 'the trial court abused its discretion')], excluded_keys: ['unsupported'] }), inputTokens: 0, outputTokens: 0 };
      }
      // Draft: 'sj' + an unsupported claim not in the brief.
      return { text: JSON.stringify({ arguments: [a('sj', 'the trial court erred by granting summary judgment'), a('unsupported', 'this claim is not in the brief')] }), inputTokens: 0, outputTokens: 0 };
    },
  };
  const bridge = makeBridge({ config: baseConfig(), supabase, model, ocr: mockOcr(), onProgress: noop, now, digest });
  const res = await bridge.run(baseInput(), { cancelled: false, throwIfCancelled() {} });
  assert.deepStrictEqual(res.arguments.map((x) => x.argument_key).sort(), ['abuse', 'sj'], 'review adds missed + drops unsupported claims');
}

// --- Idempotent interruption + restart ---
{
  const brief = new Map([[1, 'the trial court erred by granting summary judgment and abused its discretion']]);
  const supabase = mockSupabase({ opinions: { 'cl-1': 'we affirm the judgment' }, validLinkages: new Set(['05-00-00001-CV:cl-1']), briefs: { 'https://search.txcourts.gov/brief.pdf': brief }, briefPageCount: 1 });
  let calls = 0;
  const model = {
    async chat(system, input, signal) {
      signal.throwIfCancelled();
      calls++;
      if (calls === 1) throw new Error('interrupted mid-run');
      return { text: JSON.stringify({ arguments: [{ argument_key: 'sj', argument_text: 'the trial court erred by granting summary judgment', treatment: 'rejected_on_merits', ruling_appellate_disposition: 'affirmed', brief_quote: 'the trial court erred by granting summary judgment', brief_pdf_pages: [1], opinion_quote: 'we affirm the judgment' }] }), inputTokens: 1, outputTokens: 1 };
    },
  };
  const bridge = makeBridge({ config: baseConfig(), supabase, model, ocr: mockOcr(), onProgress: noop, now, digest });
  const first = await bridge.run(baseInput(), { cancelled: false, throwIfCancelled() {} });
  assert.strictEqual(first.error.code, 'MODEL_FAILED', 'first run interrupted');
  const second = await bridge.run(baseInput(), { cancelled: false, throwIfCancelled() {} });
  assert.strictEqual(second.status, 'completed', 'restart completes idempotently');
  assert.strictEqual(second.arguments.length, 1, 'restart produces the same candidate');
}

// --- Pre-call budget: chunk budget enforced before any model call ---
{
  const brief = new Map();
  for (let n = 1; n <= 100; n++) brief.set(n, 'x'.repeat(1000));
  const supabase = mockSupabase({ opinions: { 'cl-1': 'we affirm' }, validLinkages: new Set(['05-00-00001-CV:cl-1']), briefs: { 'https://search.txcourts.gov/brief.pdf': brief }, briefPageCount: 100 });
  const model = mockDeepSeek();
  const bridge = makeBridge({ config: baseConfig(), supabase, model, ocr: mockOcr(), onProgress: noop, now, digest });
  const res = await bridge.run(baseInput({ budget: { maxCostUsd: 1000, maxTokens: 1000000, maxChunks: 1, maxSeconds: 60 } }), { cancelled: false, throwIfCancelled() {} });
  assert.strictEqual(res.error.code, 'SOURCE_TOO_LARGE', 'pre-call chunk budget enforced');
  assert.strictEqual(model.calls.length, 0, 'no model call before budget rejection');
}

// --- Issue separation: distinct facts (trial_ruling) and relief stay separate ---
{
  const brief = new Map([[1, 'the trial court erred by granting summary judgment and abused its discretion by denying the motion for new trial']]);
  const supabase = mockSupabase({ opinions: { 'cl-1': 'we affirm the judgment' }, validLinkages: new Set(['05-00-00001-CV:cl-1']), briefs: { 'https://search.txcourts.gov/brief.pdf': brief }, briefPageCount: 1 });
  const model = {
    async chat(system, input, signal) {
      signal.throwIfCancelled();
      if (system.includes('re-audit')) {
        return { text: JSON.stringify({ arguments: [
          { argument_key: 'sj', argument_text: 'the trial court erred by granting summary judgment', treatment: 'rejected_on_merits', ruling_appellate_disposition: 'affirmed', trial_ruling: 'summary judgment granted', relief_requested: 'reversal and rendition' },
          { argument_key: 'mnt', argument_text: 'the trial court abused its discretion by denying the motion for new trial', treatment: 'rejected_on_merits', ruling_appellate_disposition: 'affirmed', trial_ruling: 'motion for new trial denied', relief_requested: 'reversal and remand' },
        ] }), inputTokens: 0, outputTokens: 0 };
      }
      return { text: JSON.stringify({ arguments: [] }), inputTokens: 0, outputTokens: 0 };
    },
  };
  const bridge = makeBridge({ config: baseConfig(), supabase, model, ocr: mockOcr(), onProgress: noop, now, digest });
  const res = await bridge.run(baseInput(), { cancelled: false, throwIfCancelled() {} });
  assert.strictEqual(res.status, 'completed', 'two-issue brief completes');
  assert.deepStrictEqual(res.arguments.map((a) => a.argument_key).sort(), ['mnt', 'sj'], 'distinct issues preserved separately');
  const byKey = Object.fromEntries(res.arguments.map((a) => [a.argument_key, a]));
  assert.strictEqual(byKey.sj.trial_ruling, 'summary judgment granted', 'facts (trial_ruling) preserved');
  assert.strictEqual(byKey.sj.relief_requested, 'reversal and rendition', 'relief preserved');
  assert.strictEqual(byKey.mnt.trial_ruling, 'motion for new trial denied', 'second issue facts preserved');
  assert.strictEqual(byKey.mnt.relief_requested, 'reversal and remand', 'second issue relief preserved');
}

// --- Treatment taxonomy: all enum values preserved end-to-end, none dropped ---
{
  const treatments = ['accepted_on_merits', 'rejected_on_merits', 'partially_accepted_on_merits', 'error_harmless', 'waived', 'inadequately_briefed', 'not_reached', 'moot', 'jurisdictional_dismissal', 'not_addressed', 'other_procedural', 'unclear'];
  const brief = new Map([[1, 'the trial court erred by granting summary judgment on the limitations defense']]);
  const supabase = mockSupabase({ opinions: { 'cl-1': 'we affirm the judgment' }, validLinkages: new Set(['05-00-00001-CV:cl-1']), briefs: { 'https://search.txcourts.gov/brief.pdf': brief }, briefPageCount: 1 });
  const model = {
    async chat(system, input, signal) {
      signal.throwIfCancelled();
      if (system.includes('re-audit')) {
        return { text: JSON.stringify({ arguments: treatments.map((t, i) => ({ argument_key: 'k' + i, argument_text: 'distinct issue text for taxonomy value ' + i, treatment: t, ruling_appellate_disposition: 'affirmed' })) }), inputTokens: 0, outputTokens: 0 };
      }
      return { text: JSON.stringify({ arguments: [] }), inputTokens: 0, outputTokens: 0 };
    },
  };
  const bridge = makeBridge({ config: baseConfig(), supabase, model, ocr: mockOcr(), onProgress: noop, now, digest });
  const res = await bridge.run(baseInput(), { cancelled: false, throwIfCancelled() {} });
  assert.strictEqual(res.arguments.length, treatments.length, 'no treatment value dropped');
  assert.deepStrictEqual(res.arguments.map((a) => a.treatment).sort(), [...treatments].sort(), 'all treatment values preserved');
}

// --- Dedup: differing appellate disposition never merges ---
{
  const arg = (key, disposition) => ({
    argument_key: key, argument_text: 'the trial court erred by granting summary judgment on limitations', treatment: 'rejected_on_merits', ruling_appellate_disposition: disposition,
    brief_pdf_pages: [1], existing_ruling_keys: [], brief_issue_label: '', legal_basis: '', trial_ruling: '', relief_requested: '', merits_review: 'yes', decisional_effect: 'none',
    explanation: '', brief_quote: null, opinion_quote: null, brief_quote_valid: false, opinion_quote_valid: false, confidence: 'orange', verification_status: 'candidate',
  });
  const res = conservativeDedup([arg('a', 'affirmed'), arg('b', 'reversed')]);
  assert.strictEqual(res.kept.length, 2, 'different appellate disposition never merged');
}

// --- Quote integrity: wrong opinion quote, length threshold, cited OCR page ---
{
  const doc = {
    pages: [
      { pageNumber: 1, text: 'the actual brief argument appears verbatim here', sha256: '', source: 'embedded' },
      { pageNumber: 2, text: 'ocr recovered this brief sentence verbatim too', sha256: '', source: 'ocr' },
    ],
    totalPages: 2, blankPages: [], gaps: [], documentSha256: '', numbering: 'continuous',
  };
  const opinionText = 'the court of appeals affirmed the trial court judgment';
  const arg = (over) => ({
    argument_key: 'a', existing_ruling_keys: [], brief_issue_label: '', argument_text: 'x',
    legal_basis: '', trial_ruling: '', relief_requested: '', ruling_appellate_disposition: 'affirmed',
    treatment: 'rejected_on_merits', merits_review: 'yes', decisional_effect: 'none', explanation: '',
    brief_pdf_pages: [1], brief_quote: 'the actual brief argument appears verbatim here', opinion_quote: 'the court of appeals affirmed the trial court judgment',
    brief_quote_valid: false, opinion_quote_valid: false, confidence: 'orange', verification_status: 'candidate',
    ...over,
  });
  assert.strictEqual(validateQuotes(arg(), doc, opinionText).opinion_quote_valid, true, 'verbatim opinion quote validates');
  assert.strictEqual(validateQuotes(arg({ opinion_quote: 'the supreme court reversed the trial court' }), doc, opinionText).opinion_quote_valid, false, 'wrong opinion quote rejected');
  assert.strictEqual(validateQuotes(arg({ brief_quote: 'short' }), doc, opinionText).brief_quote_valid, false, 'brief quote below 20 chars never validates');
  assert.strictEqual(validateQuotes(arg({ brief_pdf_pages: [2], brief_quote: 'ocr recovered this brief sentence verbatim too' }), doc, opinionText).brief_quote_valid, true, 'cited OCR page validates the quote');
}

// --- Incomplete coverage under limits: partial status + full receipt accounting ---
{
  const brief = new Map([[1, ''], [2, '']]);
  const supabase = mockSupabase({
    opinions: { 'cl-1': 'we affirm the judgment of the trial court in all respects' },
    validLinkages: new Set(['05-00-00001-CV:cl-1']),
    briefs: { 'https://search.txcourts.gov/brief.pdf': brief },
    briefPageCount: 2,
  });
  const ocr = mockOcr({ pages: { '1': 'the trial court erred by granting summary judgment in favor of appellee' } });
  const model = mockDeepSeek({
    reply: () => JSON.stringify({ arguments: [
      { argument_key: 'sj', argument_text: 'the trial court erred by granting summary judgment', treatment: 'rejected_on_merits', ruling_appellate_disposition: 'affirmed', brief_quote: 'the trial court erred by granting summary judgment', brief_pdf_pages: [1], opinion_quote: 'we affirm the judgment' },
    ] }),
    tokens: { in: 100, out: 50 },
  });
  const bridge = makeBridge({ config: baseConfig(), supabase, model, ocr, onProgress: noop, now, digest });
  const res = await bridge.run(baseInput(), { cancelled: false, throwIfCancelled() {} });
  assert.strictEqual(res.status, 'partial', 'unrecovered page within budget -> partial, not failed');
  assert.strictEqual(res.receipt.ocrPages, 1, 'receipt counts OCR pages');
  assert.strictEqual(res.receipt.inputTokens, 200, 'input tokens summed across draft + review');
  assert.strictEqual(res.receipt.outputTokens, 100, 'output tokens summed across calls');
  assert.strictEqual(res.receipt.totalArguments, 1, 'receipt records argument count');
  assert.strictEqual(res.receipt.quoteValidCount, 1, 'receipt records valid quote count');
  assert.ok(res.receipt.estCostUsd > 0, 'receipt records estimated cost');
  assert.strictEqual(res.coverageNote, 'chunks=1', 'coverage note records chunk count');
  assert.strictEqual(res.receipt.coverage.totalPages, 2, 'coverage reports total pages');
  assert.strictEqual(res.receipt.coverage.processedPages, 2, 'coverage reports processed pages');
  assert.strictEqual(res.receipt.coverage.ocrRecoveredPages, 1, 'coverage reports OCR-recovered pages');
  assert.deepStrictEqual(res.receipt.coverage.unresolvedPages, [], 'coverage reports unresolved pages');
  assert.deepStrictEqual(res.receipt.coverage.blankPages, [2], 'coverage reports blank pages');
  assert.strictEqual(res.receipt.coverage.chunks, 1, 'coverage reports chunk count');
  assert.deepStrictEqual(res.receipt.coverage.partialReasons, ['insufficient text on pages: 2'], 'coverage reports partial reason');
}

// --- Cancellation accounting: partial tokens retained on mid-run cancel ---
{
  const brief = new Map([[1, 'the trial court erred by granting summary judgment with enough text']]);
  const supabase = mockSupabase({ opinions: { 'cl-1': 'we affirm the judgment' }, validLinkages: new Set(['05-00-00001-CV:cl-1']), briefs: { 'https://search.txcourts.gov/brief.pdf': brief }, briefPageCount: 1 });
  let cancelled = false;
  let calls = 0;
  const model = {
    async chat(system, input, signal) {
      signal.throwIfCancelled();
      calls++;
      if (calls === 1) cancelled = true; // cancel after the first (draft) call, before review
      return { text: JSON.stringify({ arguments: [] }), inputTokens: 10, outputTokens: 5 };
    },
  };
  const signal = {
    get cancelled() { return cancelled; },
    reason: 'stop',
    throwIfCancelled() { if (cancelled) throw new Error('cancelled'); },
  };
  const bridge = makeBridge({ config: baseConfig(), supabase, model, ocr: mockOcr(), onProgress: noop, now, digest });
  const res = await bridge.run(baseInput(), signal);
  assert.strictEqual(res.error.code, 'CANCELLED', 'mid-run cancel reported');
  assert.strictEqual(res.receipt.inputTokens, 10, 'draft tokens retained in cancelled receipt');
  assert.strictEqual(res.receipt.outputTokens, 5, 'draft output tokens retained');
  assert.ok(res.receipt.estCostUsd > 0, 'cancelled receipt preserves accumulated cost');
  assert.strictEqual(res.receipt.costStatus, 'estimated', 'clean cancellation keeps the known draft cost estimated');
}

// --- Adapter identity validation: linkage, checksum, page count, opinion ---
{
  // docket/opinion linkage failure fails closed before any model/OCR call.
  const sup = mockSupabase(); // validLinkages empty
  const r1 = await makeBridge({ config: baseConfig(), supabase: sup, model: mockDeepSeek(), ocr: mockOcr(), onProgress: noop, now, digest }).run(baseInput(), { cancelled: false, throwIfCancelled() {} });
  assert.strictEqual(r1.error.code, 'DB_MISMATCH', 'linkage failure fails closed');
  assert.deepStrictEqual(sup.calls, ['verifyLinkage:05-00-00001-CV:cl-1'], 'linkage check stops before opinion/brief fetch');

  // checksum mismatch.
  const sup2 = mockSupabase({ opinions: { 'cl-1': 'we affirm' }, validLinkages: new Set(['05-00-00001-CV:cl-1']), briefs: { 'https://search.txcourts.gov/brief.pdf': new Map([[1, 'text with enough characters']]) }, briefSha256: 'aaa', briefPageCount: 1 });
  const r2 = await makeBridge({ config: baseConfig(), supabase: sup2, model: mockDeepSeek(), ocr: mockOcr(), onProgress: noop, now, digest }).run(baseInput({ expectedSha256: 'bbb' }), { cancelled: false, throwIfCancelled() {} });
  assert.strictEqual(r2.error.code, 'PDF_CHECKSUM_MISMATCH', 'checksum mismatch fails closed');

  // page count mismatch.
  const sup3 = mockSupabase({ opinions: { 'cl-1': 'we affirm' }, validLinkages: new Set(['05-00-00001-CV:cl-1']), briefs: { 'https://search.txcourts.gov/brief.pdf': new Map([[1, 'text with enough characters']]) }, briefPageCount: 5 });
  const r3 = await makeBridge({ config: baseConfig(), supabase: sup3, model: mockDeepSeek(), ocr: mockOcr(), onProgress: noop, now, digest }).run(baseInput({ expectedPageCount: 3 }), { cancelled: false, throwIfCancelled() {} });
  assert.strictEqual(r3.error.code, 'PDF_PAGE_COUNT_MISMATCH', 'page count mismatch fails closed');

  // opinion body absent.
  const sup4 = mockSupabase({ validLinkages: new Set(['05-00-00001-CV:cl-1']) });
  const r4 = await makeBridge({ config: baseConfig(), supabase: sup4, model: mockDeepSeek(), ocr: mockOcr(), onProgress: noop, now, digest }).run(baseInput(), { cancelled: false, throwIfCancelled() {} });
  assert.strictEqual(r4.error.code, 'INVALID_INPUT', 'missing opinion body fails closed');

  // scanned doc without OCR service -> OCR_REQUIRED, before any model call.
  const sup5 = mockSupabase({ opinions: { 'cl-1': 'we affirm' }, validLinkages: new Set(['05-00-00001-CV:cl-1']), briefs: { 'https://search.txcourts.gov/brief.pdf': new Map([[1, '']]) }, briefPageCount: 1 });
  const model5 = mockDeepSeek();
  const r5 = await makeBridge({ config: baseConfig({ hasOcrService: false }), supabase: sup5, model: model5, ocr: mockOcr(), onProgress: noop, now, digest }).run(baseInput(), { cancelled: false, throwIfCancelled() {} });
  assert.strictEqual(r5.error.code, 'OCR_REQUIRED', 'scanned doc without OCR fails closed');
  assert.strictEqual(model5.calls.length, 0, 'no model call before OCR check');
}

// --- OCR failure: dedicated OCR_FAILED code; transient vs permanent retryability ---
{
  const brief = new Map([[1, '']]);
  const supabase = mockSupabase({ opinions: { 'cl-1': 'we affirm' }, validLinkages: new Set(['05-00-00001-CV:cl-1']), briefs: { 'https://search.txcourts.gov/brief.pdf': brief }, briefPageCount: 1 });

  // Transient service failure -> retryable.
  const transient = makeBridge({ config: baseConfig(), supabase, model: mockDeepSeek(), ocr: mockOcr({ fail: true, failRetryable: true }), onProgress: noop, now, digest });
  const r1 = await transient.run(baseInput(), { cancelled: false, throwIfCancelled() {} });
  assert.strictEqual(r1.error.code, 'OCR_FAILED', 'OCR adapter failure reported as OCR_FAILED, not MODEL_FAILED');
  assert.strictEqual(r1.error.retryable, true, 'transient OCR failure is retryable');
  assert.strictEqual(r1.status, 'failed', 'OCR failure does not claim complete coverage');
  assert.strictEqual(r1.receipt.ocrPages, 0, 'no pages recovered on OCR failure');

  // Permanent document failure -> non-retryable (prevents indefinite retries).
  const permanent = makeBridge({ config: baseConfig(), supabase, model: mockDeepSeek(), ocr: mockOcr({ fail: true, failRetryable: false }), onProgress: noop, now, digest });
  const r2 = await permanent.run(baseInput(), { cancelled: false, throwIfCancelled() {} });
  assert.strictEqual(r2.error.code, 'OCR_FAILED', 'permanent OCR failure also reported as OCR_FAILED');
  assert.strictEqual(r2.error.retryable, false, 'permanent OCR failure is not retryable');
}

// --- Dedup: materially different legal basis / facts / ruling / relief never merge ---
{
  const arg = (key, over) => ({
    argument_key: key, argument_text: 'the trial court erred by granting summary judgment on limitations',
    treatment: 'rejected_on_merits', ruling_appellate_disposition: 'affirmed', merits_review: 'yes', decisional_effect: 'none',
    brief_pdf_pages: [1], existing_ruling_keys: [], brief_issue_label: '', legal_basis: '', trial_ruling: '', relief_requested: '',
    explanation: '', brief_quote: null, opinion_quote: null, brief_quote_valid: false, opinion_quote_valid: false, confidence: 'orange', verification_status: 'candidate',
    ...over,
  });
  const base = [arg('a', {})];
  assert.strictEqual(conservativeDedup([...base, arg('b', { legal_basis: 'insufficient evidence' })]).kept.length, 2, 'different legal basis never merges');
  assert.strictEqual(conservativeDedup([...base, arg('b', { trial_ruling: 'summary judgment granted' })]).kept.length, 2, 'different factual predicate (trial_ruling) never merges');
  assert.strictEqual(conservativeDedup([...base, arg('b', { relief_requested: 'reversal and remand' })]).kept.length, 2, 'different requested relief never merges');
  assert.strictEqual(conservativeDedup([...base, arg('b', { existing_ruling_keys: ['r1'] })]).kept.length, 2, 'different challenged rulings never merge');
}

// --- Taxonomy validation: invalid enum values normalized to unclear, never silent ---
{
  const brief = new Map([[1, 'the trial court erred by granting summary judgment on the limitations defense']]);
  const supabase = mockSupabase({ opinions: { 'cl-1': 'we affirm the judgment' }, validLinkages: new Set(['05-00-00001-CV:cl-1']), briefs: { 'https://search.txcourts.gov/brief.pdf': brief }, briefPageCount: 1 });
  const model = {
    async chat(system, input, signal) {
      signal.throwIfCancelled();
      if (system.includes('re-audit')) {
        return { text: JSON.stringify({ arguments: [
          { argument_key: 'bad_treatment', argument_text: 'issue one text with enough characters', treatment: 'not_a_real_treatment', ruling_appellate_disposition: 'affirmed' },
          { argument_key: 'bad_disposition', argument_text: 'issue two text with enough characters', treatment: 'rejected_on_merits', ruling_appellate_disposition: 'not_a_real_disposition' },
          { argument_key: 'good', argument_text: 'issue three text with enough characters', treatment: 'waived', ruling_appellate_disposition: 'reversed' },
        ] }), inputTokens: 0, outputTokens: 0 };
      }
      return { text: JSON.stringify({ arguments: [] }), inputTokens: 0, outputTokens: 0 };
    },
  };
  const bridge = makeBridge({ config: baseConfig(), supabase, model, ocr: mockOcr(), onProgress: noop, now, digest });
  const res = await bridge.run(baseInput(), { cancelled: false, throwIfCancelled() {} });
  const byKey = Object.fromEntries(res.arguments.map((a) => [a.argument_key, a]));
  assert.strictEqual(byKey.bad_treatment.treatment, 'unclear', 'invalid treatment normalized to unclear');
  assert.strictEqual(byKey.bad_disposition.ruling_appellate_disposition, 'unclear', 'invalid disposition normalized to unclear');
  assert.strictEqual(byKey.good.treatment, 'waived', 'valid treatment preserved');
  assert.strictEqual(byKey.good.ruling_appellate_disposition, 'reversed', 'valid disposition preserved');
}

// --- Coverage: missing page (gap) never yields false complete ---
{
  // brief map omits page 2 entirely; actualPageCount is still 2.
  const brief = new Map([[1, 'the trial court erred by granting summary judgment with enough text']]);
  const supabase = mockSupabase({ opinions: { 'cl-1': 'we affirm the judgment' }, validLinkages: new Set(['05-00-00001-CV:cl-1']), briefs: { 'https://search.txcourts.gov/brief.pdf': brief }, briefPageCount: 2 });
  const model = mockDeepSeek({ reply: () => JSON.stringify({ arguments: [] }) });
  const bridge = makeBridge({ config: baseConfig(), supabase, model, ocr: mockOcr(), onProgress: noop, now, digest });
  const res = await bridge.run(baseInput(), { cancelled: false, throwIfCancelled() {} });
  assert.strictEqual(res.status, 'partial', 'missing page -> partial, not false complete');
}

// --- Interrupted accounting: accumulated cost preserved on MODEL_FAILED ---
{
  const brief = new Map([[1, 'the trial court erred by granting summary judgment with enough text']]);
  const supabase = mockSupabase({ opinions: { 'cl-1': 'we affirm the judgment' }, validLinkages: new Set(['05-00-00001-CV:cl-1']), briefs: { 'https://search.txcourts.gov/brief.pdf': brief }, briefPageCount: 1 });
  let calls = 0;
  const model = {
    async chat(system, input, signal) {
      signal.throwIfCancelled();
      calls++;
      if (calls === 1) return { text: JSON.stringify({ arguments: [] }), inputTokens: 100, outputTokens: 50 };
      throw new Error('model failed on review');
    },
  };
  const bridge = makeBridge({ config: baseConfig(), supabase, model, ocr: mockOcr(), onProgress: noop, now, digest });
  const res = await bridge.run(baseInput(), { cancelled: false, throwIfCancelled() {} });
  assert.strictEqual(res.error.code, 'MODEL_FAILED', 'model failure reported');
  assert.strictEqual(res.receipt.inputTokens, 100, 'draft tokens retained on interruption');
  assert.ok(res.receipt.estCostUsd > 0, 'interrupted receipt preserves accumulated cost');
  assert.strictEqual(res.receipt.costStatus, 'unknown', 'a failed model request marks cost unknown (lower bound)');
}

// --- Cost accounting: confirmed zero vs estimated vs unknown ---
{
  // confirmed zero: linkage failure before any model call.
  const sup = mockSupabase(); // validLinkages empty
  const r0 = await makeBridge({ config: baseConfig(), supabase: sup, model: mockDeepSeek(), ocr: mockOcr(), onProgress: noop, now, digest }).run(baseInput(), { cancelled: false, throwIfCancelled() {} });
  assert.strictEqual(r0.receipt.costStatus, 'zero', 'no usage -> confirmed zero cost');
  assert.strictEqual(r0.receipt.estCostUsd, 0, 'confirmed zero cost is exactly 0');

  // unknown model WITHOUT a monetary budget: tokens consumed but no pricing -> unknown, not zero.
  const brief = new Map([[1, 'the trial court erred by granting summary judgment with enough text']]);
  const sup2 = mockSupabase({ opinions: { 'cl-1': 'we affirm the judgment' }, validLinkages: new Set(['05-00-00001-CV:cl-1']), briefs: { 'https://search.txcourts.gov/brief.pdf': brief }, briefPageCount: 1 });
  const model2 = mockDeepSeek({ reply: () => JSON.stringify({ arguments: [] }), tokens: { in: 50, out: 25 } });
  const r2 = await makeBridge({ config: baseConfig(), supabase: sup2, model: model2, ocr: mockOcr(), onProgress: noop, now, digest }).run(baseInput({ model: 'unknown/model', budget: { maxCostUsd: Infinity, maxTokens: 100000, maxChunks: 8, maxSeconds: 60 } }), { cancelled: false, throwIfCancelled() {} });
  assert.strictEqual(r2.status, 'completed', 'job completes with unknown model when no monetary budget is set');
  assert.strictEqual(r2.receipt.costStatus, 'unknown', 'no pricing entry -> unknown cost');
  assert.strictEqual(r2.receipt.estCostUsd, 0, 'unknown cost reports 0, distinguished from zero via costStatus');
}

// --- Taxonomy validation: merits_review and decisional_effect enums ---
{
  const brief = new Map([[1, 'the trial court erred by granting summary judgment on the limitations defense']]);
  const supabase = mockSupabase({ opinions: { 'cl-1': 'we affirm the judgment' }, validLinkages: new Set(['05-00-00001-CV:cl-1']), briefs: { 'https://search.txcourts.gov/brief.pdf': brief }, briefPageCount: 1 });
  const model = {
    async chat(system, input, signal) {
      signal.throwIfCancelled();
      if (system.includes('re-audit')) {
        return { text: JSON.stringify({ arguments: [
          { argument_key: 'bad_merits', argument_text: 'issue one text with enough characters', treatment: 'rejected_on_merits', ruling_appellate_disposition: 'affirmed', merits_review: 'maybe', decisional_effect: 'none' },
          { argument_key: 'bad_effect', argument_text: 'issue two text with enough characters', treatment: 'rejected_on_merits', ruling_appellate_disposition: 'affirmed', merits_review: 'yes', decisional_effect: 'invented' },
          { argument_key: 'good', argument_text: 'issue three text with enough characters', treatment: 'rejected_on_merits', ruling_appellate_disposition: 'affirmed', merits_review: 'partial', decisional_effect: 'alternative_support' },
        ] }), inputTokens: 0, outputTokens: 0 };
      }
      return { text: JSON.stringify({ arguments: [] }), inputTokens: 0, outputTokens: 0 };
    },
  };
  const bridge = makeBridge({ config: baseConfig(), supabase, model, ocr: mockOcr(), onProgress: noop, now, digest });
  const res = await bridge.run(baseInput(), { cancelled: false, throwIfCancelled() {} });
  const byKey = Object.fromEntries(res.arguments.map((a) => [a.argument_key, a]));
  assert.strictEqual(byKey.bad_merits.merits_review, 'unclear', 'invalid merits_review normalized to unclear');
  assert.strictEqual(byKey.bad_effect.decisional_effect, 'unclear', 'invalid decisional_effect normalized to unclear');
  assert.strictEqual(byKey.good.merits_review, 'partial', 'valid merits_review preserved');
  assert.strictEqual(byKey.good.decisional_effect, 'alternative_support', 'valid decisional_effect preserved');
}

// --- Coverage reconciliation: recovered OCR page clears its gap; unresolved remain ---
{
  const doc = mergeOcr(new Map([[1, '']]), 3, { pages: { '2': 'ocr recovered page two with enough text' } }, digest);
  assert.deepStrictEqual(doc.gaps, [3], 'page 3 missing and unOCRable -> gap');
  assert.deepStrictEqual(doc.blankPages, [1], 'page 1 present but empty -> blank');
  const page2 = doc.pages.find((p) => p.pageNumber === 2);
  assert.ok(page2 && page2.source === 'ocr' && page2.text.length >= 20, 'page 2 recovered by OCR, gap cleared');
  assert.strictEqual(doc.pages.some((p) => p.pageNumber === 3), false, 'unresolved page 3 is absent from pages');
}

// --- Coverage reconciliation at pipeline level: recovered page clears gap; unresolved stays partial ---
{
  const brief = new Map([[1, '']]); // pages 2 and 3 missing from map
  const supabase = mockSupabase({ opinions: { 'cl-1': 'we affirm the judgment' }, validLinkages: new Set(['05-00-00001-CV:cl-1']), briefs: { 'https://search.txcourts.gov/brief.pdf': brief }, briefPageCount: 3 });
  const ocr = mockOcr({ pages: { '2': 'ocr recovered page two with enough text for validation' } });
  const model = mockDeepSeek({ reply: () => JSON.stringify({ arguments: [] }) });
  const bridge = makeBridge({ config: baseConfig(), supabase, model, ocr, onProgress: noop, now, digest });
  const res = await bridge.run(baseInput(), { cancelled: false, throwIfCancelled() {} });
  assert.strictEqual(res.status, 'partial', 'unresolved page 3 keeps partial status');
  assert.deepStrictEqual(res.receipt.coverage.unresolvedPages, [3], 'coverage reports unresolved page 3');
  assert.deepStrictEqual(res.receipt.coverage.partialReasons, ['missing pages: 3', 'insufficient text on pages: 1'], 'coverage reports partial reasons');
}

// --- Unknown model pricing: reject before any model call when a monetary budget is set ---
{
  const brief = new Map([[1, 'the trial court erred by granting summary judgment with enough text']]);
  const supabase = mockSupabase({ opinions: { 'cl-1': 'we affirm the judgment' }, validLinkages: new Set(['05-00-00001-CV:cl-1']), briefs: { 'https://search.txcourts.gov/brief.pdf': brief }, briefPageCount: 1 });
  const model = mockDeepSeek({ reply: () => JSON.stringify({ arguments: [] }), tokens: { in: 50, out: 25 } });
  const bridge = makeBridge({ config: baseConfig(), supabase, model, ocr: mockOcr(), onProgress: noop, now, digest });
  const res = await bridge.run(baseInput({ model: 'unknown/model' }), { cancelled: false, throwIfCancelled() {} });
  assert.strictEqual(res.error.code, 'UNKNOWN_MODEL_PRICING', 'unknown model with a monetary budget fails closed');
  assert.strictEqual(res.error.retryable, false, 'unknown model pricing is non-retryable');
  assert.strictEqual(model.calls.length, 0, 'no model call before pricing rejection');
}

// --- Retry contract: bounded attempts + exponential backoff ---
{
  const p = DEFAULT_RETRY_POLICY;
  assert.strictEqual(p.maxAttempts, 3, 'default max attempts is 3');
  assert.strictEqual(shouldRetry(true, 0, p), true, 'first retry allowed');
  assert.strictEqual(shouldRetry(true, 1, p), true, 'second retry allowed');
  assert.strictEqual(shouldRetry(true, 2, p), false, 'third retry rejected (bounded)');
  assert.strictEqual(shouldRetry(false, 0, p), false, 'permanent failure never retried');
  assert.strictEqual(backoffDelayMs(p, 1), 1000, 'first backoff equals base');
  assert.strictEqual(backoffDelayMs(p, 2), 2000, 'second backoff doubles');
  assert.strictEqual(backoffDelayMs(p, 3), 4000, 'third backoff doubles again');
  assert.strictEqual(backoffDelayMs(p, 6), 30000, 'backoff capped at max');
}

// --- OCR unrecognized (non-structured) error -> conservative non-retryable ---
{
  const brief = new Map([[1, '']]);
  const supabase = mockSupabase({ opinions: { 'cl-1': 'we affirm' }, validLinkages: new Set(['05-00-00001-CV:cl-1']), briefs: { 'https://search.txcourts.gov/brief.pdf': brief }, briefPageCount: 1 });
  const rawOcr = {
    async extract(req, signal) {
      signal.throwIfCancelled();
      throw new Error('unstructured ocr failure');
    },
  };
  const bridge = makeBridge({ config: baseConfig(), supabase, model: mockDeepSeek(), ocr: rawOcr, onProgress: noop, now, digest });
  const res = await bridge.run(baseInput(), { cancelled: false, throwIfCancelled() {} });
  assert.strictEqual(res.error.code, 'OCR_FAILED', 'unrecognized OCR error still OCR_FAILED');
  assert.strictEqual(res.error.retryable, false, 'unrecognized OCR error is non-retryable (conservative default)');
}

console.log('All bridge integration tests passed.');
