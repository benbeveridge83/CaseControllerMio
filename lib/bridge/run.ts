// Characterization pipeline. Composes the injectable database, model and OCR
// adapters into one job: fail-closed config → fetch → OCR → overlapping chunk →
// classify per chunk → independent review → conservative dedup → originating-page/
// chunk quote validation → receipt. Runtime-independent and fully testable with mocks.

import type { BridgeDeps } from './adapters.ts';
import type { BridgeJobInput, BridgeJobResult, BridgeReceipt, BridgeError, ArgumentResult, CancellationSignal } from './types.ts';
import { checkConfig } from './config.ts';
import { mergeOcr, type OcrDocument, type OcrResponse, OcrError } from './ocr.ts';
import { chunkDocument } from './chunk.ts';
import { conservativeDedup } from './dedup.ts';
import { validateQuotes } from './quote.ts';

const OVERLAP_PAGES = 2;
// Per-chunk size must keep brief-chunk + opinion + prompt under the model input
// bound (255k); 80k leaves headroom for the opinion and the review-pass draft.
const CHUNK_CHARS = 80000;
interface ModelPricing { inputPerM: number; outputPerM: number; }
// Model-specific pricing. A model absent from this table has an unknown cost.
const MODEL_PRICING: Record<string, ModelPricing> = {
  'deepseek/deepseek-v4.1-flash-1214': { inputPerM: 0.27, outputPerM: 1.1 },
};

type CostStatus = 'zero' | 'estimated' | 'unknown';

// Cost accounting with an explicit confidence signal:
//   'zero'      — no recorded usage and no failed request (cost is exactly 0)
//   'estimated' — fully priced from recorded usage
//   'unknown'   — pricing absent, or a request failed without returning usage
//                 (recorded tokens are then a lower bound, not a confirmed total)
function computeCost(model: string, tokensIn: number, tokensOut: number, unknownUsage: boolean): { estCostUsd: number; costStatus: CostStatus } {
  const pricing = MODEL_PRICING[model];
  const estCostUsd = pricing ? tokensIn * pricing.inputPerM / 1e6 + tokensOut * pricing.outputPerM / 1e6 : 0;
  const costStatus: CostStatus = !pricing
    ? 'unknown'
    : unknownUsage
      ? 'unknown'
      : tokensIn === 0 && tokensOut === 0
        ? 'zero'
        : 'estimated';
  return { estCostUsd, costStatus };
}

const PROMPT = 'You are classifying Texas appellate arguments. Return STRICT JSON only: {"arguments":[{"argument_key":"snake","argument_text":"...","treatment":"accepted_on_merits|rejected_on_merits|partially_accepted_on_merits|error_harmless|waived|inadequately_briefed|not_reached|moot|jurisdictional_dismissal|not_addressed|other_procedural|unclear","ruling_appellate_disposition":"affirmed|reversed|modified|partially_reversed|not_reached|waived|dismissed|vacated|unclear","brief_quote":"verbatim 20+ chars","opinion_quote":"verbatim 20+ chars or null","brief_pdf_pages":[1]}]}. Never invent arguments.';
const VERIFY = ' Independently re-audit the draft arguments against the opinion: correct mislabeled outcomes, add missed distinct arguments, move duplicates to "excluded_keys". Return the same JSON schema.';

const TREATMENTS = new Set(['accepted_on_merits', 'rejected_on_merits', 'partially_accepted_on_merits', 'error_harmless', 'waived', 'inadequately_briefed', 'not_reached', 'moot', 'jurisdictional_dismissal', 'not_addressed', 'other_procedural', 'unclear']);
const DISPOSITIONS = new Set(['affirmed', 'reversed', 'modified', 'partially_reversed', 'not_reached', 'waived', 'dismissed', 'vacated', 'unclear']);
const MERITS_REVIEW = new Set(['yes', 'no', 'partial', 'unclear']);
const DECISIONAL_EFFECT = new Set(['dispositive_for_relief', 'dispositive_against_relief', 'alternative_support', 'harmless', 'none', 'unclear']);

// Validate a classification enum. An unknown/absent value is normalized to 'unclear'
// rather than silently accepted, so a hallucinated label can never enter the database.
function enumOrUnclear(value: unknown, allowed: Set<string>): string {
  const s = String(value ?? '');
  return allowed.has(s) ? s : 'unclear';
}

function normalizeArg(a: any): ArgumentResult {
  return {
    argument_key: String(a.argument_key ?? ''),
    existing_ruling_keys: (Array.isArray(a.existing_ruling_keys) ? a.existing_ruling_keys : []).map(String),
    brief_issue_label: String(a.brief_issue_label ?? ''),
    argument_text: String(a.argument_text ?? ''),
    legal_basis: String(a.legal_basis ?? ''),
    trial_ruling: String(a.trial_ruling ?? ''),
    relief_requested: String(a.relief_requested ?? ''),
    ruling_appellate_disposition: enumOrUnclear(a.ruling_appellate_disposition, DISPOSITIONS),
    treatment: enumOrUnclear(a.treatment, TREATMENTS),
    merits_review: enumOrUnclear(a.merits_review, MERITS_REVIEW),
    decisional_effect: enumOrUnclear(a.decisional_effect, DECISIONAL_EFFECT),
    explanation: String(a.explanation ?? ''),
    brief_pdf_pages: (Array.isArray(a.brief_pdf_pages) ? a.brief_pdf_pages : []).map(Number).filter((n: number) => Number.isSafeInteger(n) && n > 0),
    brief_quote: a.brief_quote ? String(a.brief_quote) : null,
    opinion_quote: a.opinion_quote ? String(a.opinion_quote) : null,
    brief_quote_valid: false,
    opinion_quote_valid: false,
    confidence: 'orange',
    verification_status: 'candidate',
  };
}

function parseArgs(text: string): ArgumentResult[] {
  let obj: any = null;
  try { obj = JSON.parse(text); } catch {
    const m = text.match(/\{[\s\S]*\}/);
    if (m) { try { obj = JSON.parse(m[0]); } catch { return []; } } else { return []; }
  }
  const arr = Array.isArray(obj?.arguments) ? obj.arguments : [];
  return arr.map(normalizeArg).filter((a: ArgumentResult) => a.argument_key);
}

function buildInput(priorRulings: any[], briefText: string, opinionText: string): string {
  return 'PRIOR RULINGS (reference only):\n' + JSON.stringify(priorRulings) + '\nBRIEF:\n' + briefText + '\nOPINION:\n' + opinionText;
}

export function makeBridge(deps: BridgeDeps): import('./adapters.ts').Bridge {
  async function run(input: BridgeJobInput, signal: CancellationSignal): Promise<BridgeJobResult> {
    const startMs = deps.now();
    const startedAt = new Date(startMs).toISOString();
    let tokensIn = 0, tokensOut = 0, chunksCount = 0, ocrPages = 0, unknownUsage = false;

    const fail = (code: BridgeError['code'], message: string, retryable: boolean): BridgeJobResult => {
      const cost = computeCost(input.model, tokensIn, tokensOut, unknownUsage);
      const receipt: BridgeReceipt = {
        jobId: input.jobId, model: input.model, status: 'failed',
        inputTokens: tokensIn, outputTokens: tokensOut, estCostUsd: cost.estCostUsd, costStatus: cost.costStatus,
        elapsedMs: deps.now() - startMs, chunks: chunksCount, ocrPages,
        totalArguments: 0, quoteValidCount: 0, startedAt, finishedAt: new Date(deps.now()).toISOString(),
      };
      return { jobId: input.jobId, status: 'failed', arguments: [], coverageNote: '', receipt, error: { jobId: input.jobId, code, message, retryable } };
    };

    const cfg = checkConfig(deps.config);
    if (!cfg.ok) return fail(cfg.error as BridgeError['code'], cfg.message ?? 'config error', false);
    if (!input.jobId || !input.mediaVersionId || !input.docketNo || !input.opinionId || !input.sourceUrl) {
      return fail('INVALID_INPUT', 'missing required job fields', false);
    }
    if (!MODEL_PRICING[input.model] && Number.isFinite(input.budget.maxCostUsd)) {
      // A monetary budget cannot be enforced against an unknown-priced model, so
      // fail closed before any model call rather than treating unknown cost as zero.
      return fail('UNKNOWN_MODEL_PRICING', `model "${input.model}" has no configured pricing; cannot enforce a monetary budget`, false);
    }

    try {
      signal.throwIfCancelled();
      deps.onProgress({ jobId: input.jobId, phase: 'fetching', updatedAt: new Date(deps.now()).toISOString() });

      if (!(await deps.supabase.verifyLinkage(input.docketNo, input.opinionId))) {
        return fail('DB_MISMATCH', 'docket/opinion linkage failed', false);
      }
      const op = await deps.supabase.fetchOpinion(input.docketNo, input.opinionId);
      if (!op?.body) return fail('INVALID_INPUT', 'opinion not found', false);
      const opinionText = op.body;

      const brief = await deps.supabase.fetchBrief(input.sourceUrl, input.expectedSha256, input.expectedPageCount);
      if (input.expectedSha256 && brief.retrievedSha256 !== String(input.expectedSha256).toLowerCase()) {
        return fail('PDF_CHECKSUM_MISMATCH', 'brief PDF checksum mismatch', false);
      }
      if (input.expectedPageCount != null && brief.actualPageCount !== input.expectedPageCount) {
        return fail('PDF_PAGE_COUNT_MISMATCH', 'brief page count mismatch', false);
      }

      const blank = [...brief.pages.entries()].filter(([, t]) => String(t).trim().length < 20).map(([n]) => n);
      const scanned = brief.pages.size === 0 || blank.length >= Math.ceil(brief.actualPageCount * 0.3);
      // Missing pages (1..actualPageCount absent from the brief map) are coverage gaps,
      // never silently-omitted pages — otherwise a missing page would yield a false "completed".
      const presentPages = new Set(brief.pages.keys());
      const gaps: number[] = [];
      for (let n = 1; n <= brief.actualPageCount; n++) if (!presentPages.has(n)) gaps.push(n);
      let doc: OcrDocument = {
        pages: [...brief.pages.entries()].map(([n, t]) => ({ pageNumber: n, text: String(t), sha256: '', source: 'embedded' as const })),
        totalPages: brief.actualPageCount, blankPages: blank, gaps, documentSha256: brief.retrievedSha256, numbering: gaps.length === 0 ? 'continuous' : 'gapped',
      };
      if (scanned) {
        if (!deps.config.hasOcrService) return fail('OCR_REQUIRED', 'scanned document requires OCR', false);
        deps.onProgress({ jobId: input.jobId, phase: 'ocr', updatedAt: new Date(deps.now()).toISOString() });
        let ocrRes: OcrResponse;
        try {
          ocrRes = await deps.ocr.extract({ sourceUrl: input.sourceUrl, pageCount: brief.actualPageCount, blankPages: blank }, signal);
        } catch (e) {
          if (signal.cancelled) return fail('CANCELLED', signal.reason ?? 'job cancelled', false);
          // Permanent document failures are not retryable; transient service
          // failures are. An unrecognized throw defaults to non-retryable so a
          // corrupt document can never loop the caller into indefinite retries.
          const retryable = e instanceof OcrError ? e.retryable : false;
          return fail('OCR_FAILED', e instanceof Error ? e.message : String(e), retryable);
        }
        doc = mergeOcr(brief.pages, brief.actualPageCount, ocrRes, deps.digest);
        ocrPages = Object.keys(ocrRes.pages ?? {}).length;
      }

      deps.onProgress({ jobId: input.jobId, phase: 'classifying', updatedAt: new Date(deps.now()).toISOString() });
      const chunks = chunkDocument(doc, CHUNK_CHARS, OVERLAP_PAGES, input.budget.maxChunks);
      chunksCount = chunks.length;

      const draftArgs: ArgumentResult[] = [];
      for (const c of chunks) {
        signal.throwIfCancelled();
        const r = await deps.model.chat(PROMPT, buildInput(input.priorRulings, c.text, opinionText), signal);
        tokensIn += r.inputTokens; tokensOut += r.outputTokens;
        draftArgs.push(...parseArgs(r.text));
      }
      const review = await deps.model.chat(PROMPT + VERIFY, buildInput(input.priorRulings, '', opinionText) + '\nDRAFT:\n' + JSON.stringify({ arguments: draftArgs }), signal);
      tokensIn += review.inputTokens; tokensOut += review.outputTokens;
      const deduped = conservativeDedup(parseArgs(review.text)).kept;

      const validated = deduped.map((a) => {
        const chunk = chunks.find((c) => c.pages.some((p) => a.brief_pdf_pages.includes(p)));
        const v = validateQuotes(a, doc, opinionText, chunk?.pages);
        a.brief_quote_valid = v.brief_quote_valid;
        a.opinion_quote_valid = v.opinion_quote_valid;
        a.confidence = v.brief_quote_valid && v.opinion_quote_valid ? 'yellow' : 'orange';
        return a;
      });

      const cost = computeCost(input.model, tokensIn, tokensOut, false);
      if (cost.estCostUsd > input.budget.maxCostUsd || tokensIn + tokensOut > input.budget.maxTokens || chunksCount > input.budget.maxChunks) {
        return fail('BUDGET_EXCEEDED', 'budget cap exceeded', false);
      }
      if (deps.now() - startMs > input.budget.maxSeconds * 1000) return fail('TIMEOUT', 'job exceeded time budget', false);

      const finishedAt = new Date(deps.now()).toISOString();
      const status = (doc.gaps.length || doc.blankPages.length) ? ('partial' as const) : ('completed' as const);
      const quoteValidCount = validated.filter((a) => a.brief_quote_valid && a.opinion_quote_valid).length;
      const partialReasons: string[] = [];
      if (doc.gaps.length) partialReasons.push('missing pages: ' + doc.gaps.join(','));
      if (doc.blankPages.length) partialReasons.push('insufficient text on pages: ' + doc.blankPages.join(','));
      const coverage = {
        totalPages: doc.totalPages,
        processedPages: doc.pages.length,
        ocrRecoveredPages: doc.pages.filter((p) => p.source === 'ocr').length,
        unresolvedPages: doc.gaps,
        blankPages: doc.blankPages,
        chunks: chunksCount,
        partialReasons,
      };
      const receipt: BridgeReceipt = {
        jobId: input.jobId, model: input.model, status,
        inputTokens: tokensIn, outputTokens: tokensOut, estCostUsd: cost.estCostUsd, costStatus: cost.costStatus,
        elapsedMs: deps.now() - startMs, chunks: chunksCount, ocrPages,
        totalArguments: validated.length, quoteValidCount, startedAt, finishedAt,
        coverage,
      };
      deps.onProgress({ jobId: input.jobId, phase: 'done', updatedAt: finishedAt });
      return { jobId: input.jobId, status, arguments: validated, coverageNote: 'chunks=' + chunksCount, receipt };
    } catch (e) {
      if (signal.cancelled) return fail('CANCELLED', signal.reason ?? 'job cancelled', false);
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes('SOURCE_TOO_LARGE')) return fail('SOURCE_TOO_LARGE', msg, false);
      // A model (or downstream) call failed without returning usage, so the
      // recorded token total is a lower bound, not a confirmed total.
      unknownUsage = true;
      return fail('MODEL_FAILED', msg, true);
    }
  }
  return { run };
}
