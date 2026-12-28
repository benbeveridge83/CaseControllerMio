// Secured-runtime worker entry point around the frozen characterization bridge.
//
// The frozen pipeline (`lib/bridge`) is stateless: one `run(input, signal)` returns
// a result with `error.retryable` and a receipt carrying `estCostUsd` + `costStatus`
// and a `coverage` report. This worker adds the runtime orchestration the pipeline
// intentionally omits, and owns no secrets or real records — adapters are injected.
//
//   • isolated job routing — refuse any project host other than the authorized one
//   • bounded retries       — retry only `retryable` failures, capped at maxAttempts
//   • cumulative budgets    — sum known cost across attempts; stop before exceeding
//   • safe pause on unknown costs — halt (never retry) when incurred cost is unknown
//   • idempotent receipts   — deterministic for the same jobId + adapters
//
// Remaining live dependencies (wired by the edge function, not this module):
//   • Supabase adapter (service/relay credential + project URL host)
//   • DeepSeek adapter (AI gateway key or Vercel OIDC)
//   • OCR service endpoint (optional until a scanned PDF appears)
//   • Deno/edge runtime hosting the worker
//   • Klein Bridge job dispatch invoking this worker with real adapters

import { makeBridge } from '../bridge/run.ts';
import { INTENDED_SUPABASE_HOST } from '../bridge/config.ts';
import { DEFAULT_RETRY_POLICY, backoffDelayMs, type RetryPolicy } from '../bridge/retry.ts';
import type { Bridge, BridgeDeps } from '../bridge/adapters.ts';
import type { BridgeJobInput, BridgeJobResult, CancellationSignal } from '../bridge/types.ts';
import { makeMemoryStore, type JobStore } from './store.ts';
import { priceForModel, type RuntimeModelAdapter, type ModelPricing } from './adapters.ts';

export interface WorkerOptions {
  /** The only project host the worker is authorized to route jobs to. */
  authorizedSupabaseHost: string;
  /** Job-state/checkpoint store for idempotency and concurrency (default: memory). */
  store?: JobStore;
  /** Deterministic input fingerprint (defaults to all input fields). */
  fingerprint?: (input: BridgeJobInput) => string;
  /** Candidate write — called exactly once when a job first completes (never on replay). */
  persist?: (result: BridgeJobResult) => Promise<void>;
  retryPolicy?: RetryPolicy;
  /** Cumulative monetary ceiling across all attempts (default: no limit). */
  maxCumulativeCostUsd?: number;
  /** Injectable backoff sleep (tests inject a no-op; default is a real delay). */
  sleep?: (ms: number) => Promise<void>;
  /** Injectable bridge factory (tests inject a fake; default is the real pipeline). */
  bridgeFactory?: (deps: BridgeDeps) => Bridge;
}

export type WorkerOutcome =
  | {
      ok: true;
      jobId: string;
      result?: BridgeJobResult;
      attempts: number;
      replayed: boolean;
      resumed: boolean;
      cumulativeCostUsd: number;
      costKnown: boolean;
      paused: boolean;
      budgetExhausted: boolean;
      pauseReason?: string;
    }
  | {
      ok: false;
      jobId: string;
      reason: 'identity' | 'cancelled' | 'conflict' | 'busy' | 'error';
      message: string;
    };

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function defaultFingerprint(input: BridgeJobInput): string {
  return JSON.stringify([
    input.jobId, input.mediaVersionId, input.docketNo, input.opinionId,
    input.sourceUrl, input.expectedSha256, input.expectedPageCount,
    input.priorRulings, input.model, input.budget,
  ]);
}

// Thrown by the reservation wrapper when a request is rejected BEFORE dispatch.
class ReservationRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReservationRejectedError';
  }
}

// A fail-closed terminal result with no model call and zero recorded usage.
function failClosedResult(jobId: string, model: string, code: string, message: string): BridgeJobResult {
  const ts = new Date(0).toISOString();
  return {
    jobId, status: 'failed', arguments: [], coverageNote: '',
    receipt: {
      jobId, model, status: 'failed', inputTokens: 0, outputTokens: 0, estCostUsd: 0, costStatus: 'zero',
      elapsedMs: 0, chunks: 0, ocrPages: 0, totalArguments: 0, quoteValidCount: 0, startedAt: ts, finishedAt: ts,
    },
    error: { jobId, code, message, retryable: false },
  };
}

// Conservative per-request buffer for message framing/role markers not counted by
// the input strings themselves (chat-message structure, JSON, separators).
const MESSAGE_OVERHEAD_TOKENS = 64;

// UTF-8 byte length is a guaranteed upper bound on byte-level BPE token count
// (every token encodes at least one byte), so it safely covers Unicode, emoji and
// surrogate pairs — unlike UTF-16 `length`, which can under-count CJK/emoji.
function utf8ByteLength(s: string): number {
  return new TextEncoder().encode(s).length;
}

// Conservative token bound for a complete request (system + user + framing).
// Exported for the cost-bound regression tests.
export function estimateRequestTokens(system: string, input: string): number {
  return utf8ByteLength(system) + utf8ByteLength(input) + MESSAGE_OVERHEAD_TOKENS;
}

export function makeWorker(opts: WorkerOptions) {
  const policy = opts.retryPolicy ?? DEFAULT_RETRY_POLICY;
  const maxCumulativeCostUsd = opts.maxCumulativeCostUsd ?? Number.POSITIVE_INFINITY;
  const sleep = opts.sleep ?? defaultSleep;
  const bridgeFactory = opts.bridgeFactory ?? makeBridge;
  const fingerprint = opts.fingerprint ?? defaultFingerprint;
  const store = opts.store ?? makeMemoryStore();

  // Wrap the model adapter to reserve cost and record dispatch — the point of no
  // return past which a crash must never be auto-released (the request may have
  // executed and billed). A request whose maximum cost cannot fit the remaining
  // budget is rejected BEFORE the underlying adapter is called.
  function trackDispatch(
    deps: BridgeDeps,
    jobId: string,
    token: string,
    ctx: { reserved: number; rejected: boolean; attemptBudget: number; pricing: ModelPricing; maxOutputTokens: number },
  ): void {
    const original = deps.model.chat.bind(deps.model);
    deps.model.chat = async (system, inputText, sig) => {
      // Conservative maximum cost: input bytes (a guaranteed upper bound on tokens)
      // plus message overhead at the input rate, and the full enforceable output
      // ceiling at the output rate.
      const inputTokens = estimateRequestTokens(system, inputText);
      const maxCost = (inputTokens * ctx.pricing.inputPerM + ctx.maxOutputTokens * ctx.pricing.outputPerM) / 1e6;
      if (maxCost > ctx.attemptBudget - ctx.reserved) {
        ctx.rejected = true;
        throw new ReservationRejectedError(
          `request maximum cost $${maxCost.toFixed(8)} exceeds the remaining budget $${(ctx.attemptBudget - ctx.reserved).toFixed(8)}`,
        );
      }
      if (!(await store.reserveCost(jobId, token, maxCost))) throw new Error('ownership lost');
      if (!(await store.markDispatched(jobId, token))) throw new Error('ownership lost');
      ctx.reserved += maxCost;
      let r;
      try {
        r = await original(system, inputText, sig);
      } catch (e) {
        // The reservation stays (conservative): the request may have been billed.
        throw e;
      }
      const actual = (r.inputTokens * ctx.pricing.inputPerM + r.outputTokens * ctx.pricing.outputPerM) / 1e6;
      const over = Math.max(0, maxCost - actual);
      if (over > 0) await store.releaseReservation(jobId, token, over);
      ctx.reserved -= over;
      return r;
    };
  }

  async function persistAndComplete(jobId: string, token: string, result: BridgeJobResult): Promise<void> {
    await opts.persist?.(result);
    if (!(await store.markPersisted(jobId, token))) throw new Error('ownership lost');
    if (!(await store.complete(jobId, token, result))) throw new Error('ownership lost');
  }

  async function resumeFromCheckpoint(
    jobId: string,
    stage: 'model_done' | 'persisted',
    result: BridgeJobResult,
    token: string,
    attempts: number,
    cumulativeCostUsd: number,
  ): Promise<WorkerOutcome> {
    try {
      if (stage === 'model_done') {
        await opts.persist?.(result);
        if (!(await store.markPersisted(jobId, token))) throw new Error('ownership lost');
      }
      if (!(await store.complete(jobId, token, result))) throw new Error('ownership lost');
      return { ok: true, jobId, result, attempts, replayed: false, resumed: true, cumulativeCostUsd, costKnown: true, paused: false, budgetExhausted: false };
    } catch (e) {
      await store.pause(jobId, token, result);
      return { ok: true, jobId, result, attempts, replayed: false, resumed: false, cumulativeCostUsd, costKnown: false, paused: true, budgetExhausted: false, pauseReason: 'resume failed; requires reconciliation' };
    }
  }

  async function runJob(
    input: BridgeJobInput,
    signal: CancellationSignal,
    makeDeps: () => BridgeDeps,
  ): Promise<WorkerOutcome> {
    if (opts.authorizedSupabaseHost !== INTENDED_SUPABASE_HOST) {
      return { ok: false, jobId: input.jobId, reason: 'identity', message: `unauthorized project host "${opts.authorizedSupabaseHost}"` };
    }

    const fp = fingerprint(input);
    let claim;
    try {
      claim = await store.claim(input.jobId, fp);
    } catch (e) {
      return { ok: false, jobId: input.jobId, reason: 'error', message: e instanceof Error ? e.message : String(e) };
    }
    if (claim.status === 'corrupt') {
      return { ok: false, jobId: input.jobId, reason: 'error', message: 'job record is corrupted; reconciliation required' };
    }

    if (claim.status === 'replay') {
      return { ok: true, jobId: input.jobId, result: claim.result, attempts: claim.attempts ?? 0, replayed: true, resumed: false, cumulativeCostUsd: claim.cumulativeCostUsd ?? 0, costKnown: true, paused: false, budgetExhausted: false };
    }
    if (claim.status === 'paused') {
      return { ok: true, jobId: input.jobId, result: claim.result, attempts: claim.attempts ?? 0, replayed: false, resumed: false, cumulativeCostUsd: claim.cumulativeCostUsd ?? 0, costKnown: false, paused: true, budgetExhausted: false, pauseReason: 'execution or incurred cost cannot be determined' };
    }
    if (claim.status === 'conflict') {
      return { ok: false, jobId: input.jobId, reason: 'conflict', message: 'jobId reused with a different input' };
    }
    if (claim.status === 'busy') {
      return { ok: false, jobId: input.jobId, reason: 'busy', message: 'job already in progress' };
    }
    if (claim.status === 'resume') {
      return resumeFromCheckpoint(input.jobId, claim.stage, claim.result, claim.token, claim.attempts ?? 0, claim.cumulativeCostUsd ?? 0);
    }

    const token = claim.token;
    let attempts = claim.attempts ?? 0;
    let cumulativeCostUsd = claim.cumulativeCostUsd ?? 0;
    let lastResult: BridgeJobResult | null = null;

    try {
      for (;;) {
        if (signal.cancelled) {
          await store.release(input.jobId, token);
          return { ok: false, jobId: input.jobId, reason: 'cancelled', message: signal.reason ?? 'job cancelled' };
        }

        // Enforce the remaining budget BEFORE each retry.
        if (attempts > 0 && cumulativeCostUsd >= maxCumulativeCostUsd) {
          const result = lastResult as BridgeJobResult;
          await store.fail(input.jobId, token, result);
          return { ok: true, jobId: input.jobId, result, attempts, replayed: false, resumed: false, cumulativeCostUsd, costKnown: true, paused: false, budgetExhausted: true };
        }

        // Enforce the total-attempt limit BEFORE dispatching (preserves retry limits across resubmissions).
        if (attempts >= policy.maxAttempts) {
          const result = (lastResult ?? claim.result) as BridgeJobResult | undefined;
          if (result) await store.fail(input.jobId, token, result);
          return { ok: true, jobId: input.jobId, result, attempts, replayed: false, resumed: false, cumulativeCostUsd, costKnown: true, paused: false, budgetExhausted: false };
        }

        const deps = makeDeps();
        if (deps.config.intendedSupabaseHost !== opts.authorizedSupabaseHost) {
          await store.release(input.jobId, token);
          return { ok: false, jobId: input.jobId, reason: 'identity', message: `config host "${deps.config.intendedSupabaseHost}" does not match authorized "${opts.authorizedSupabaseHost}"` };
        }

        // Pre-dispatch guard: the maximum request cost must be boundable, else fail
        // closed before any model call.
        const pricing = priceForModel(deps.config.model);
        if (!pricing || !Number.isFinite(pricing.inputPerM) || !Number.isFinite(pricing.outputPerM) || pricing.inputPerM < 0 || pricing.outputPerM < 0) {
          const result = failClosedResult(input.jobId, input.model, 'UNKNOWN_MODEL_PRICING', `model "${deps.config.model}" has invalid pricing; cannot bound the maximum request cost`);
          await store.complete(input.jobId, token, result);
          return { ok: true, jobId: input.jobId, result, attempts, replayed: false, resumed: false, cumulativeCostUsd, costKnown: true, paused: false, budgetExhausted: false };
        }
        const maxOutputTokens = (deps.model as Partial<RuntimeModelAdapter>).maxOutputTokens ?? deps.config.maxOutputTokens;
        if (!Number.isFinite(maxOutputTokens) || maxOutputTokens <= 0) {
          const result = failClosedResult(input.jobId, input.model, 'UNKNOWN_MODEL_PRICING', 'output-token ceiling is not bounded; cannot reserve a maximum request cost');
          await store.complete(input.jobId, token, result);
          return { ok: true, jobId: input.jobId, result, attempts, replayed: false, resumed: false, cumulativeCostUsd, costKnown: true, paused: false, budgetExhausted: false };
        }

        // Use the lower of the original job budget and the remaining cumulative budget.
        const attemptBudget = Math.min(input.budget.maxCostUsd, Math.max(0, maxCumulativeCostUsd - cumulativeCostUsd));
        const ctx = { reserved: 0, rejected: false, attemptBudget, pricing, maxOutputTokens };
        trackDispatch(deps, input.jobId, token, ctx);
        const budgetInput = { ...input, budget: { ...input.budget, maxCostUsd: attemptBudget } };
        const result = await bridgeFactory(deps).run(budgetInput, signal);
        attempts++;
        lastResult = result;

        // A request was rejected before dispatch because its maximum cost would not
        // fit. The bridge aborted mid-attempt; the completed calls' cost is in the
        // receipt, and the rejected request was never dispatched (zero extra calls).
        if (ctx.rejected) {
          cumulativeCostUsd += result.receipt.estCostUsd;
          const usage = { attempts, cumulativeCostUsd, retriesDone: attempts - 1 };
          await store.recordUsage(input.jobId, token, usage); // clears the reservation
          const rejectionResult = { ...result, error: { jobId: input.jobId, code: 'BUDGET_EXCEEDED' as const, message: 'remaining budget cannot cover the maximum cost of the next request', retryable: false } };
          await store.fail(input.jobId, token, rejectionResult);
          return { ok: true, jobId: input.jobId, result: rejectionResult, attempts, replayed: false, resumed: false, cumulativeCostUsd, costKnown: true, paused: false, budgetExhausted: true };
        }

        if (result.receipt.costStatus === 'unknown') {
          await store.pause(input.jobId, token, result);
          return { ok: true, jobId: input.jobId, result, attempts, replayed: false, resumed: false, cumulativeCostUsd, costKnown: false, paused: true, budgetExhausted: false, pauseReason: 'execution or incurred cost cannot be determined' };
        }
        cumulativeCostUsd += result.receipt.estCostUsd;
        const usage = { attempts, cumulativeCostUsd, retriesDone: attempts - 1 };

        if (!result.error) {
          // Successful result: atomically checkpoint result + usage before persisting.
          if (!(await store.checkpoint(input.jobId, token, result, usage))) throw new Error('ownership lost');
          await persistAndComplete(input.jobId, token, result);
          return { ok: true, jobId: input.jobId, result, attempts, replayed: false, resumed: false, cumulativeCostUsd, costKnown: true, paused: false, budgetExhausted: false };
        }

        // Permanent (non-retryable) failure: terminal; replay returns it without re-running.
        if (!result.error.retryable) {
          await store.recordUsage(input.jobId, token, usage);
          await store.complete(input.jobId, token, result);
          return { ok: true, jobId: input.jobId, result, attempts, replayed: false, resumed: false, cumulativeCostUsd, costKnown: true, paused: false, budgetExhausted: false };
        }

        // Retryable failure: record usage only (no successful checkpoint to resume).
        await store.recordUsage(input.jobId, token, usage);
        await sleep(backoffDelayMs(policy, attempts));
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      // Crash recovery: release ONLY when no billable work occurred.
      let rec = null;
      try { rec = await store.get(input.jobId); } catch { rec = null; }
      if (!rec || rec.status !== 'in_progress' || rec.token !== token) {
        return { ok: false, jobId: input.jobId, reason: 'error', message: msg };
      }
      if (rec.stage === 'claimed') {
        try { await store.release(input.jobId, token); } catch {}
        return { ok: false, jobId: input.jobId, reason: 'error', message: msg };
      }
      if (rec.stage === 'dispatched') {
        try { await store.pause(input.jobId, token); } catch {}
        return { ok: true, jobId: input.jobId, result: undefined, attempts, replayed: false, resumed: false, cumulativeCostUsd, costKnown: false, paused: true, budgetExhausted: false, pauseReason: 'execution or incurred cost cannot be determined' };
      }
      // model_done / persisted: a checkpoint exists — resume on the next submission.
      return { ok: false, jobId: input.jobId, reason: 'error', message: 'crashed after model results; checkpoint preserved for resume' };
    }
  }

  return { runJob };
}
