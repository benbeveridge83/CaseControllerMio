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
import { DEFAULT_RETRY_POLICY, shouldRetry, backoffDelayMs, type RetryPolicy } from '../bridge/retry.ts';
import type { Bridge, BridgeDeps } from '../bridge/adapters.ts';
import type { BridgeJobInput, BridgeJobResult, CancellationSignal } from '../bridge/types.ts';
import { makeMemoryStore, type JobStore } from './store.ts';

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

const noopSleep = async () => {};

function defaultFingerprint(input: BridgeJobInput): string {
  return JSON.stringify([
    input.jobId, input.mediaVersionId, input.docketNo, input.opinionId,
    input.sourceUrl, input.expectedSha256, input.expectedPageCount,
    input.priorRulings, input.model, input.budget,
  ]);
}

export function makeWorker(opts: WorkerOptions) {
  const policy = opts.retryPolicy ?? DEFAULT_RETRY_POLICY;
  const maxCumulativeCostUsd = opts.maxCumulativeCostUsd ?? Number.POSITIVE_INFINITY;
  const sleep = opts.sleep ?? noopSleep;
  const bridgeFactory = opts.bridgeFactory ?? makeBridge;
  const fingerprint = opts.fingerprint ?? defaultFingerprint;
  const store = opts.store ?? makeMemoryStore();

  // Wrap the model adapter to record dispatch — the point of no return past which
  // a crash must never be auto-released (the request may have executed and billed).
  function trackDispatch(deps: BridgeDeps, jobId: string, token: string): void {
    const original = deps.model.chat.bind(deps.model);
    deps.model.chat = async (system, inputText, sig) => {
      if (!(await store.markDispatched(jobId, token))) throw new Error('ownership lost');
      return original(system, inputText, sig);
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
  ): Promise<WorkerOutcome> {
    try {
      if (stage === 'model_done') {
        await opts.persist?.(result);
        if (!(await store.markPersisted(jobId, token))) throw new Error('ownership lost');
      }
      if (!(await store.complete(jobId, token, result))) throw new Error('ownership lost');
      return { ok: true, jobId, result, attempts: 0, replayed: false, resumed: true, cumulativeCostUsd: 0, costKnown: true, paused: false, budgetExhausted: false };
    } catch (e) {
      await store.pause(jobId, token, result);
      return { ok: true, jobId, result, attempts: 0, replayed: false, resumed: false, cumulativeCostUsd: 0, costKnown: false, paused: true, budgetExhausted: false, pauseReason: 'resume failed; requires reconciliation' };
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
      return { ok: true, jobId: input.jobId, result: claim.result, attempts: 0, replayed: true, resumed: false, cumulativeCostUsd: 0, costKnown: true, paused: false, budgetExhausted: false };
    }
    if (claim.status === 'paused') {
      return { ok: true, jobId: input.jobId, result: claim.result, attempts: 0, replayed: false, resumed: false, cumulativeCostUsd: 0, costKnown: false, paused: true, budgetExhausted: false, pauseReason: 'execution or incurred cost cannot be determined' };
    }
    if (claim.status === 'conflict') {
      return { ok: false, jobId: input.jobId, reason: 'conflict', message: 'jobId reused with a different input' };
    }
    if (claim.status === 'busy') {
      return { ok: false, jobId: input.jobId, reason: 'busy', message: 'job already in progress' };
    }
    if (claim.status === 'resume') {
      return resumeFromCheckpoint(input.jobId, claim.stage, claim.result, claim.token);
    }

    const token = claim.token;
    let attempts = 0;
    let retriesDone = 0;
    let cumulativeCostUsd = 0;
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

        const deps = makeDeps();
        if (deps.config.intendedSupabaseHost !== opts.authorizedSupabaseHost) {
          await store.release(input.jobId, token);
          return { ok: false, jobId: input.jobId, reason: 'identity', message: `config host "${deps.config.intendedSupabaseHost}" does not match authorized "${opts.authorizedSupabaseHost}"` };
        }

        trackDispatch(deps, input.jobId, token);
        const result = await bridgeFactory(deps).run(input, signal);
        attempts++;
        lastResult = result;
        if (!(await store.checkpoint(input.jobId, token, result))) throw new Error('ownership lost');

        if (result.receipt.costStatus === 'unknown') {
          await store.pause(input.jobId, token, result);
          return { ok: true, jobId: input.jobId, result, attempts, replayed: false, resumed: false, cumulativeCostUsd, costKnown: false, paused: true, budgetExhausted: false, pauseReason: 'execution or incurred cost cannot be determined' };
        }
        cumulativeCostUsd += result.receipt.estCostUsd;

        if (!result.error) {
          await persistAndComplete(input.jobId, token, result);
          return { ok: true, jobId: input.jobId, result, attempts, replayed: false, resumed: false, cumulativeCostUsd, costKnown: true, paused: false, budgetExhausted: false };
        }

        // Permanent (non-retryable) failure: terminal; replay returns it without re-running.
        if (!result.error.retryable) {
          await store.complete(input.jobId, token, result);
          return { ok: true, jobId: input.jobId, result, attempts, replayed: false, resumed: false, cumulativeCostUsd, costKnown: true, paused: false, budgetExhausted: false };
        }

        // Retryable but in-run retry budget exhausted: allow a future re-execution.
        if (!shouldRetry(true, retriesDone, policy)) {
          await store.fail(input.jobId, token, result);
          return { ok: true, jobId: input.jobId, result, attempts, replayed: false, resumed: false, cumulativeCostUsd, costKnown: true, paused: false, budgetExhausted: false };
        }

        await sleep(backoffDelayMs(policy, retriesDone + 1));
        retriesDone++;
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
