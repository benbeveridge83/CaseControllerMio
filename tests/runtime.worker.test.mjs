// Offline tests for the runtime worker + adapter, wrapping the frozen bridge
// pipeline with synthetic adapters only. No network, no secrets, no real records.
//   node --experimental-strip-types tests/runtime.worker.test.mjs

import assert from 'node:assert';
import { makeWorker, estimateRequestTokens } from '../lib/runtime/worker.ts';
import { makeRuntimeDeps, RUNTIME_MODEL_PRICING, priceForModel } from '../lib/runtime/adapters.ts';
import { INTENDED_SUPABASE_HOST } from '../lib/bridge/config.ts';
import { mockSupabase, mockDeepSeek, mockOcr } from '../lib/bridge/mocks.ts';
import { makeMemoryStore } from '../lib/runtime/store.ts';

const now = () => 1_700_000_000_000;
const digest = async (d) => Array.from(new Uint8Array(d)).reduce((s, b) => s + b.toString(16).padStart(2, '0'), '');
const noop = () => {};
function clock(initial = 0) { let t = initial; return { now: () => t, advance: (ms) => { t += ms; } }; }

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

const signal = { cancelled: false, throwIfCancelled() { if (this.cancelled) throw new Error('cancelled'); } };

function validDeps() {
  return makeRuntimeDeps({
    config: baseConfig(), supabase: mockSupabase(), model: mockDeepSeek(), ocr: mockOcr(),
    onProgress: noop, now, digest,
  });
}

// Fake BridgeJobResult builders for worker orchestration tests.
function receipt(over = {}) {
  return {
    jobId: 'j1', model: 'deepseek/deepseek-v4.1-flash-1214', status: 'completed',
    inputTokens: 0, outputTokens: 0, estCostUsd: 0, costStatus: 'estimated',
    elapsedMs: 0, chunks: 1, ocrPages: 0, totalArguments: 0, quoteValidCount: 0,
    startedAt: 'x', finishedAt: 'x',
    ...over,
  };
}
function okResult() {
  return { jobId: 'j1', status: 'completed', arguments: [], coverageNote: 'chunks=1', receipt: receipt() };
}
function okResultWithCost(estCostUsd) {
  return { jobId: 'j1', status: 'completed', arguments: [], coverageNote: 'chunks=1', receipt: receipt({ estCostUsd }) };
}
function transientFail(costUsd = 0.01) {
  return {
    jobId: 'j1', status: 'failed', arguments: [], coverageNote: '',
    receipt: receipt({ status: 'failed', estCostUsd: costUsd, costStatus: 'estimated' }),
    error: { jobId: 'j1', code: 'MODEL_FAILED', message: 'transient', retryable: true },
  };
}
function unknownCostFail() {
  return {
    jobId: 'j1', status: 'failed', arguments: [], coverageNote: '',
    receipt: receipt({ status: 'failed', estCostUsd: 0, costStatus: 'unknown' }),
    error: { jobId: 'j1', code: 'MODEL_FAILED', message: 'failed without usage', retryable: true },
  };
}

// --- Identity: unauthorized project host rejected before any run ---
{
  const worker = makeWorker({ authorizedSupabaseHost: 'evil.supabase.co' });
  let built = false;
  const out = await worker.runJob(baseInput(), signal, () => { built = true; return validDeps(); });
  assert.strictEqual(out.ok, false, 'identity failure');
  assert.strictEqual(out.reason, 'identity', 'identity reason');
  assert.strictEqual(out.jobId, 'j1', 'jobId echoed');
  assert.strictEqual(built, false, 'no deps built / no bridge run on identity failure');
}

// --- Identity: config host mismatch rejected ---
{
  const worker = makeWorker({ authorizedSupabaseHost: INTENDED_SUPABASE_HOST });
  const badDeps = makeRuntimeDeps({
    config: baseConfig({ intendedSupabaseHost: 'other.supabase.co' }),
    supabase: mockSupabase(), model: mockDeepSeek(), ocr: mockOcr(),
    onProgress: noop, now, digest,
  });
  const out = await worker.runJob(baseInput(), signal, () => badDeps);
  assert.strictEqual(out.ok, false, 'config host mismatch rejected');
  assert.strictEqual(out.reason, 'identity', 'identity reason');
}

// --- Bounded retries: transient failure then success ---
{
  const results = [transientFail(), okResult()];
  const worker = makeWorker({
    authorizedSupabaseHost: INTENDED_SUPABASE_HOST,
    bridgeFactory: () => ({ run: async () => results.shift() }),
    sleep: async () => {},
  });
  const out = await worker.runJob(baseInput(), signal, () => validDeps());
  assert.strictEqual(out.ok, true, 'worker outcome ok');
  assert.strictEqual(out.attempts, 2, 'retried once then succeeded');
  assert.strictEqual(out.result.status, 'completed', 'terminal success');
  assert.strictEqual(out.paused, false, 'not paused');
}

// --- Bounded retries: gives up after maxAttempts ---
{
  const worker = makeWorker({
    authorizedSupabaseHost: INTENDED_SUPABASE_HOST,
    bridgeFactory: () => ({ run: async () => transientFail() }),
    sleep: async () => {},
  });
  const out = await worker.runJob(baseInput(), signal, () => validDeps());
  assert.strictEqual(out.ok, true, 'worker outcome ok');
  assert.strictEqual(out.attempts, 3, 'maxAttempts reached');
  assert.strictEqual(out.result.error.retryable, true, 'last result is the retryable failure');
  assert.strictEqual(out.paused, false, 'not paused (cost was known)');
}

// --- Cumulative budget: stop once the ceiling is reached ---
{
  const worker = makeWorker({
    authorizedSupabaseHost: INTENDED_SUPABASE_HOST,
    maxCumulativeCostUsd: 0.015,
    bridgeFactory: () => ({ run: async () => transientFail(0.01) }),
    sleep: async () => {},
  });
  const out = await worker.runJob(baseInput(), signal, () => validDeps());
  assert.strictEqual(out.attempts, 2, 'stopped once cumulative cost reached the ceiling');
  assert.strictEqual(out.cumulativeCostUsd, 0.02, 'cumulative cost accumulated across attempts');
  assert.strictEqual(out.budgetExhausted, true, 'budget enforced before the next retry');
}

// --- Safe pause on unknown cost ---
{
  const worker = makeWorker({
    authorizedSupabaseHost: INTENDED_SUPABASE_HOST,
    bridgeFactory: () => ({ run: async () => unknownCostFail() }),
    sleep: async () => {},
  });
  const out = await worker.runJob(baseInput(), signal, () => validDeps());
  assert.strictEqual(out.ok, true, 'worker outcome ok');
  assert.strictEqual(out.paused, true, 'paused on unknown cost');
  assert.strictEqual(out.attempts, 1, 'did not retry');
  assert.strictEqual(out.costKnown, false, 'cost unknown flagged');
  assert.strictEqual(out.pauseReason, 'execution or incurred cost cannot be determined', 'pause reason');
}

// --- True idempotency: replay returns the stored receipt with zero model calls / writes ---
{
  const store = makeMemoryStore();
  let modelCalls = 0;
  let writes = 0;
  const worker = makeWorker({
    authorizedSupabaseHost: INTENDED_SUPABASE_HOST,
    store,
    bridgeFactory: () => ({ run: async () => { modelCalls++; return okResult(); } }),
    persist: async () => { writes++; },
  });
  const a = await worker.runJob(baseInput(), signal, () => validDeps());
  const b = await worker.runJob(baseInput(), signal, () => validDeps());
  assert.strictEqual(a.ok, true, 'first run ok');
  assert.strictEqual(a.replayed, false, 'first run is not a replay');
  assert.strictEqual(b.ok, true, 'second run ok');
  assert.strictEqual(b.replayed, true, 'second run replays the stored receipt');
  assert.deepStrictEqual(a.result, b.result, 'same receipt');
  assert.strictEqual(b.attempts, 1, 'replay reports the historical attempt count (zero additional attempts)');
  assert.strictEqual(modelCalls, 1, 'zero duplicate model calls');
  assert.strictEqual(writes, 1, 'zero duplicate candidate writes');
}

// --- Concurrency: a second submission while in flight is rejected as busy ---
{
  const store = makeMemoryStore();
  let modelCalls = 0;
  let release;
  const gate = new Promise((res) => { release = res; });
  const worker = makeWorker({
    authorizedSupabaseHost: INTENDED_SUPABASE_HOST,
    store,
    bridgeFactory: () => ({ run: async () => { modelCalls++; await gate; return okResult(); } }),
  });
  const p1 = worker.runJob(baseInput(), signal, () => validDeps());
  const second = await worker.runJob(baseInput(), signal, () => validDeps());
  assert.strictEqual(second.ok, false, 'simultaneous submission rejected');
  assert.strictEqual(second.reason, 'busy', 'busy reason');
  release();
  const first = await p1;
  assert.strictEqual(first.ok, true, 'first submission completes');
  assert.strictEqual(modelCalls, 1, 'only one model execution across simultaneous submissions');
}

// --- Conflicting inputs with the same jobId are rejected ---
{
  const store = makeMemoryStore();
  const worker = makeWorker({
    authorizedSupabaseHost: INTENDED_SUPABASE_HOST,
    store,
    bridgeFactory: () => ({ run: async () => okResult() }),
  });
  const a = await worker.runJob(baseInput(), signal, () => validDeps());
  const b = await worker.runJob(baseInput({ sourceUrl: 'https://different/brief.pdf' }), signal, () => validDeps());
  assert.strictEqual(a.ok, true, 'first run ok');
  assert.strictEqual(b.ok, false, 'conflicting input rejected');
  assert.strictEqual(b.reason, 'conflict', 'conflict reason');
}

// --- Interrupted job: a thrown bridge releases the claim so a restart re-runs ---
{
  const store = makeMemoryStore();
  let calls = 0;
  const worker = makeWorker({
    authorizedSupabaseHost: INTENDED_SUPABASE_HOST,
    store,
    bridgeFactory: () => ({ run: async () => { calls++; if (calls === 1) throw new Error('crash'); return okResult(); } }),
  });
  const first = await worker.runJob(baseInput(), signal, () => validDeps());
  assert.strictEqual(first.ok, false, 'interruption surfaces as error');
  assert.strictEqual(first.reason, 'error', 'error reason');
  const second = await worker.runJob(baseInput(), signal, () => validDeps());
  assert.strictEqual(second.ok, true, 'restart re-runs the job');
  assert.strictEqual(calls, 2, 'one crash + one successful run');
}

// --- Runtime adapter assembles injected deps ---
{
  const deps = makeRuntimeDeps({
    config: baseConfig(), supabase: mockSupabase(), model: mockDeepSeek(), ocr: mockOcr(),
    onProgress: noop, now, digest,
  });
  assert.strictEqual(deps.config.intendedSupabaseHost, INTENDED_SUPABASE_HOST, 'host preserved');
  assert.strictEqual(typeof deps.supabase.fetchOpinion, 'function', 'supabase adapter wired');
  assert.strictEqual(typeof deps.model.chat, 'function', 'model adapter wired');
  assert.strictEqual(typeof deps.ocr.extract, 'function', 'ocr adapter wired');
  assert.strictEqual(typeof deps.onProgress, 'function', 'progress sink wired');
  assert.strictEqual(deps.now(), 1_700_000_000_000, 'injected clock used');
  assert.strictEqual(typeof deps.digest, 'function', 'digest wired');
}

// --- Crash recovery ---

function countingModel() {
  const calls = [];
  return {
    calls,
    async chat(system, input, signal) {
      signal.throwIfCancelled();
      calls.push(1);
      return { text: '{"arguments":[]}', inputTokens: 0, outputTokens: 0 };
    },
  };
}

function depsWith(model) {
  return () => makeRuntimeDeps({
    config: baseConfig(), supabase: mockSupabase(), model, ocr: mockOcr(),
    onProgress: noop, now, digest,
  });
}

function crashBridge({ dispatch, crash }) {
  return (deps) => ({
    run: async (input, signal) => {
      if (dispatch) await deps.model.chat('sys', 'in', signal);
      if (crash) throw new Error('crash');
      return okResult();
    },
  });
}

// --- Crash before model dispatch: safe to restart automatically ---
{
  const store = makeMemoryStore();
  const model = countingModel();
  let runs = 0;
  const worker = makeWorker({
    authorizedSupabaseHost: INTENDED_SUPABASE_HOST,
    store,
    bridgeFactory: () => ({ run: async () => { runs++; if (runs === 1) throw new Error('crash before dispatch'); return okResult(); } }),
  });
  const first = await worker.runJob(baseInput(), signal, depsWith(model));
  assert.strictEqual(first.ok, false, 'crash before dispatch surfaces as error');
  assert.strictEqual(first.reason, 'error', 'error reason');
  const second = await worker.runJob(baseInput(), signal, depsWith(model));
  assert.strictEqual(second.ok, true, 'safe restart re-runs');
  assert.strictEqual(runs, 2, 'one crash + one successful run');
  assert.strictEqual(model.calls.length, 0, 'no model was dispatched before the crash');
}

// --- Crash after dispatch before response: pause (no auto-repeat) + repeated paused ---
{
  const store = makeMemoryStore();
  const model = countingModel();
  const worker = makeWorker({
    authorizedSupabaseHost: INTENDED_SUPABASE_HOST,
    store,
    bridgeFactory: crashBridge({ dispatch: true, crash: true }),
  });
  const first = await worker.runJob(baseInput(), signal, depsWith(model));
  assert.strictEqual(first.ok, true, 'paused outcome is ok');
  assert.strictEqual(first.paused, true, 'paused (ambiguous dispatch)');
  assert.strictEqual(first.costKnown, false, 'cost unknown');
  assert.strictEqual(model.calls.length, 1, 'model dispatched once');
  const second = await worker.runJob(baseInput(), signal, depsWith(model));
  assert.strictEqual(second.ok, true, 'repeated paused submission ok');
  assert.strictEqual(second.paused, true, 'returns paused state');
  assert.strictEqual(second.attempts, 0, 'no re-execution');
  assert.strictEqual(model.calls.length, 1, 'no duplicate model call on repeated paused submission');
}

// --- Crash after results before persistence: resume from checkpoint (no re-model) ---
{
  const c = clock();
  const store = makeMemoryStore({ leaseMs: 1000, now: c.now });
  const model = countingModel();
  let writes = 0;
  let persistCalls = 0;
  const worker = makeWorker({
    authorizedSupabaseHost: INTENDED_SUPABASE_HOST,
    store,
    bridgeFactory: crashBridge({ dispatch: true, crash: false }),
    persist: async () => { persistCalls++; if (persistCalls === 1) throw new Error('crash before persist'); writes++; },
  });
  const first = await worker.runJob(baseInput(), signal, depsWith(model));
  assert.strictEqual(first.ok, false, 'crash after results surfaces as error');
  c.advance(2000); // lease expires -> checkpoint resumable
  const second = await worker.runJob(baseInput(), signal, depsWith(model));
  assert.strictEqual(second.ok, true, 'resume completes');
  assert.strictEqual(second.resumed, true, 'resumed from checkpoint');
  assert.strictEqual(model.calls.length, 1, 'no duplicate model call on resume');
  assert.strictEqual(writes, 1, 'persisted once (on resume)');
}

// --- Crash after persistence before completion: recover without duplicate write ---
{
  const c = clock();
  const base = makeMemoryStore({ leaseMs: 1000, now: c.now });
  let completeCalls = 0;
  const store = {
    ...base,
    async complete(jobId, token, result) {
      completeCalls++;
      if (completeCalls === 1) throw new Error('crash before completion');
      return base.complete(jobId, token, result);
    },
  };
  const model = countingModel();
  let writes = 0;
  const worker = makeWorker({
    authorizedSupabaseHost: INTENDED_SUPABASE_HOST,
    store,
    bridgeFactory: crashBridge({ dispatch: true, crash: false }),
    persist: async () => { writes++; },
  });
  const first = await worker.runJob(baseInput(), signal, depsWith(model));
  assert.strictEqual(first.ok, false, 'crash after persistence surfaces as error');
  c.advance(2000); // lease expires -> persisted checkpoint resumable
  const second = await worker.runJob(baseInput(), signal, depsWith(model));
  assert.strictEqual(second.ok, true, 'recovered');
  assert.strictEqual(second.resumed, true, 'resumed from persisted checkpoint');
  assert.strictEqual(model.calls.length, 1, 'no duplicate model call');
  assert.strictEqual(writes, 1, 'no duplicate candidate write');
}

// --- Worker restart with shared job storage: checkpoints survive instances ---
{
  const c = clock();
  const store = makeMemoryStore({ leaseMs: 1000, now: c.now });
  const model = countingModel();
  let writes = 0;
  let persistCalls = 0;
  const opts = {
    authorizedSupabaseHost: INTENDED_SUPABASE_HOST,
    store,
    bridgeFactory: crashBridge({ dispatch: true, crash: false }),
    persist: async () => { persistCalls++; if (persistCalls === 1) throw new Error('crash'); writes++; },
  };
  const workerA = makeWorker(opts);
  const workerB = makeWorker(opts);
  const first = await workerA.runJob(baseInput(), signal, depsWith(model));
  assert.strictEqual(first.ok, false, 'worker A crashes after results');
  c.advance(2000); // lease expires -> checkpoint resumable
  const second = await workerB.runJob(baseInput(), signal, depsWith(model));
  assert.strictEqual(second.ok, true, 'worker B resumes from the shared checkpoint');
  assert.strictEqual(second.resumed, true, 'resumed');
  assert.strictEqual(model.calls.length, 1, 'checkpoint preserved across worker instances');
  assert.strictEqual(writes, 1, 'no duplicate write across restart');
}

// --- Durable accounting: cumulative cost + attempt count survive resubmission ---
{
  const store = makeMemoryStore();
  const worker = makeWorker({
    authorizedSupabaseHost: INTENDED_SUPABASE_HOST,
    store,
    bridgeFactory: () => ({ run: async () => transientFail(0.01) }),
    sleep: async () => {},
  });
  const a = await worker.runJob(baseInput(), signal, () => validDeps());
  assert.strictEqual(a.attempts, 3, 'first submission uses 3 attempts');
  assert.strictEqual(a.cumulativeCostUsd, 0.03, 'cumulative cost across 3 attempts');
  const b = await worker.runJob(baseInput(), signal, () => validDeps());
  assert.strictEqual(b.attempts, 3, 'resubmission does not reset the attempt count');
  assert.strictEqual(b.cumulativeCostUsd, 0.03, 'resubmission does not reset cumulative cost');
}

// --- Retry dispatch clears the prior attempt's checkpoint ---
{
  const store = makeMemoryStore();
  const c1 = await store.claim('j1', 'fp');
  await store.markDispatched('j1', c1.token);
  await store.checkpoint('j1', c1.token, okResult());
  await store.markDispatched('j1', c1.token); // retry dispatch
  const rec = await store.get('j1');
  assert.strictEqual(rec.stage, 'dispatched', 'retry dispatch clears the prior checkpoint');
  assert.strictEqual(rec.result, undefined, 'prior checkpoint result cleared');
}

// --- Concurrent worker cannot take over an active checkpoint (lease) ---
{
  const c = clock();
  const store = makeMemoryStore({ leaseMs: 1000, now: c.now });
  const c1 = await store.claim('j1', 'fp');
  await store.checkpoint('j1', c1.token, okResult());
  const c2 = await store.claim('j1', 'fp');
  assert.strictEqual(c2.status, 'busy', 'active checkpoint not taken over');
  c.advance(2000);
  const c3 = await store.claim('j1', 'fp');
  assert.strictEqual(c3.status, 'resume', 'expired checkpoint resumes');
}

// --- Retry backoff passes the expected bounded delays ---
{
  const delays = [];
  const worker = makeWorker({
    authorizedSupabaseHost: INTENDED_SUPABASE_HOST,
    bridgeFactory: () => ({ run: async () => transientFail() }),
    sleep: async (ms) => { delays.push(ms); },
  });
  await worker.runJob(baseInput(), signal, () => validDeps());
  assert.deepStrictEqual(delays, [1000, 2000, 4000], 'bounded exponential backoff delays');
}

// --- Default digest is a real SHA-256 ---
{
  const deps = makeRuntimeDeps({ config: baseConfig(), supabase: mockSupabase(), model: mockDeepSeek(), ocr: mockOcr(), onProgress: noop, now });
  const h = await deps.digest(new TextEncoder().encode('abc'));
  assert.strictEqual(h, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', 'default digest is SHA-256');
}

// --- Remaining budget is passed into each attempt and prevents overrun ---
{
  const store = makeMemoryStore();
  const seen = [];
  const worker = makeWorker({
    authorizedSupabaseHost: INTENDED_SUPABASE_HOST,
    store,
    maxCumulativeCostUsd: 0.020,
    bridgeFactory: () => ({
      run: async (input) => {
        seen.push(input.budget.maxCostUsd);
        const cost = 0.019;
        if (cost > input.budget.maxCostUsd) {
          return { jobId: 'j1', status: 'failed', arguments: [], coverageNote: '', receipt: receipt({ status: 'failed', estCostUsd: cost, costStatus: 'estimated' }), error: { jobId: 'j1', code: 'BUDGET_EXCEEDED', message: 'budget exceeded', retryable: false } };
        }
        return transientFail(cost);
      },
    }),
    sleep: async () => {},
  });
  const out = await worker.runJob(baseInput(), signal, () => validDeps());
  assert.strictEqual(seen.length, 2, 'two attempts made');
  assert.strictEqual(seen[0], 0.02, 'first attempt gets the full budget');
  assert.ok(Math.abs(seen[1] - 0.001) < 1e-12, 'second attempt gets the remaining budget (~0.001)');
  assert.strictEqual(out.result.error.code, 'BUDGET_EXCEEDED', 'request exceeding remaining budget is rejected');
  assert.strictEqual(out.attempts, 2, 'two attempts made');
}

// --- Cancellation during backoff is honored ---
{
  const store = makeMemoryStore();
  const sig = { cancelled: false, throwIfCancelled() { if (this.cancelled) throw new Error('cancelled'); } };
  const worker = makeWorker({
    authorizedSupabaseHost: INTENDED_SUPABASE_HOST,
    store,
    bridgeFactory: () => ({ run: async () => transientFail() }),
    sleep: async () => { sig.cancelled = true; },
  });
  const out = await worker.runJob(baseInput(), sig, () => validDeps());
  assert.strictEqual(out.ok, false, 'cancelled outcome');
  assert.strictEqual(out.reason, 'cancelled', 'cancelled reason');
}

// --- Retryable failure is not checkpointed as a successful result ---
{
  const store = makeMemoryStore();
  const worker = makeWorker({
    authorizedSupabaseHost: INTENDED_SUPABASE_HOST,
    store,
    bridgeFactory: () => ({ run: async () => transientFail() }),
    sleep: async () => {},
  });
  await worker.runJob(baseInput(), signal, () => validDeps());
  const rec = await store.get('j1');
  assert.strictEqual(rec.status, 'failed', 'retryable failure leaves the job failed');
  assert.notStrictEqual(rec.stage, 'model_done', 'no successful checkpoint for a retryable failure');
}

// --- Pre-dispatch monetary enforcement (fail-closed reservation guard) ---

function reservingModel({ maxOutputTokens = 8000, inputTokens = 0, outputTokens = 0 } = {}) {
  const calls = [];
  return {
    calls,
    maxOutputTokens,
    async chat(system, input, signal) {
      signal.throwIfCancelled();
      calls.push(1);
      return { text: '{"arguments":[]}', inputTokens, outputTokens };
    },
  };
}

// A thrown model error becomes a MODEL_FAILED result with unknown cost, as the
// frozen bridge does when `chat` throws.
function modelFailed(estCostUsd, message) {
  return { jobId: 'j1', status: 'failed', arguments: [], coverageNote: '', receipt: receipt({ status: 'failed', estCostUsd, costStatus: 'unknown' }), error: { jobId: 'j1', code: 'MODEL_FAILED', message, retryable: true } };
}

// $0.019 spent against a $0.020 budget; the next request's maximum cost exceeds the
// remaining $0.001 -> zero additional model calls.
{
  const store = makeMemoryStore();
  const model = reservingModel({ maxOutputTokens: 2000 }); // max cost ~ $0.0022 > $0.001
  let run = 0;
  const worker = makeWorker({
    authorizedSupabaseHost: INTENDED_SUPABASE_HOST,
    store,
    maxCumulativeCostUsd: 0.020,
    bridgeFactory: (deps) => ({
      run: async (input, signal) => {
        run++;
        if (run === 1) return transientFail(0.019);
        try { await deps.model.chat('sys', 'x', signal); } catch (e) { return modelFailed(0, e.message); }
        return okResult();
      },
    }),
    sleep: async () => {},
  });
  const out = await worker.runJob(baseInput(), signal, depsWith(model));
  assert.strictEqual(out.budgetExhausted, true, 'budget exhausted before dispatch');
  assert.strictEqual(out.result.error.code, 'BUDGET_EXCEEDED', 'BUDGET_EXCEEDED');
  assert.strictEqual(model.calls.length, 0, 'zero additional model calls');
}

// Budget exhaustion between the draft call and the independent review call.
{
  const store = makeMemoryStore();
  const model = reservingModel({ maxOutputTokens: 1000, outputTokens: 1000 }); // max/actual ~ $0.0011
  const worker = makeWorker({
    authorizedSupabaseHost: INTENDED_SUPABASE_HOST,
    store,
    maxCumulativeCostUsd: 0.0015,
    bridgeFactory: (deps) => ({
      run: async (input, signal) => {
        try {
          await deps.model.chat('draft', 'x', signal);   // affordable
          await deps.model.chat('review', 'x', signal);  // rejected
        } catch (e) { return modelFailed(0.0011, e.message); }
        return okResult();
      },
    }),
  });
  const out = await worker.runJob(baseInput(), signal, depsWith(model));
  assert.strictEqual(out.budgetExhausted, true, 'budget exhausted between draft and review');
  assert.strictEqual(out.result.error.code, 'BUDGET_EXCEEDED', 'BUDGET_EXCEEDED');
  assert.strictEqual(model.calls.length, 1, 'draft dispatched, review rejected (one model call)');
}

// Budget exhaustion between document chunks.
{
  const store = makeMemoryStore();
  const model = reservingModel({ maxOutputTokens: 1000, outputTokens: 1000 });
  const worker = makeWorker({
    authorizedSupabaseHost: INTENDED_SUPABASE_HOST,
    store,
    maxCumulativeCostUsd: 0.0025,
    bridgeFactory: (deps) => ({
      run: async (input, signal) => {
        try {
          await deps.model.chat('c', 'x', signal);
          await deps.model.chat('c', 'x', signal);
          await deps.model.chat('c', 'x', signal); // rejected
        } catch (e) { return modelFailed(0.0022, e.message); }
        return okResult();
      },
    }),
  });
  const out = await worker.runJob(baseInput(), signal, depsWith(model));
  assert.strictEqual(out.budgetExhausted, true, 'budget exhausted between chunks');
  assert.strictEqual(out.result.error.code, 'BUDGET_EXCEEDED', 'BUDGET_EXCEEDED');
  assert.strictEqual(model.calls.length, 2, 'two chunks dispatched, third rejected');
}

// The original job budget (lower than the cumulative worker ceiling) is enforced.
{
  const store = makeMemoryStore();
  const model = reservingModel({ maxOutputTokens: 1000, outputTokens: 1000 });
  const seen = [];
  const worker = makeWorker({
    authorizedSupabaseHost: INTENDED_SUPABASE_HOST,
    store,
    maxCumulativeCostUsd: 1, // generous worker ceiling
    bridgeFactory: (deps) => ({
      run: async (input, signal) => {
        seen.push(input.budget.maxCostUsd);
        try {
          await deps.model.chat('c', 'x', signal);
          await deps.model.chat('c', 'x', signal); // rejected
        } catch (e) { return modelFailed(0.0011, e.message); }
        return okResult();
      },
    }),
  });
  const out = await worker.runJob(baseInput({ budget: { maxCostUsd: 0.0015, maxTokens: 100000, maxChunks: 8, maxSeconds: 60 } }), signal, depsWith(model));
  assert.strictEqual(seen[0], 0.0015, 'bridge receives the lower original budget, not the worker ceiling');
  assert.strictEqual(out.budgetExhausted, true, 'budget exhausted');
  assert.strictEqual(model.calls.length, 1, 'one call fits the lower original budget');
}

// Unknown pricing fails closed before any model call.
{
  const store = makeMemoryStore();
  const model = reservingModel();
  let bridged = false;
  const worker = makeWorker({
    authorizedSupabaseHost: INTENDED_SUPABASE_HOST,
    store,
    bridgeFactory: () => { bridged = true; return { run: async () => okResult() }; },
  });
  const out = await worker.runJob(baseInput({ model: 'unknown/model' }), signal, () => makeRuntimeDeps({ config: baseConfig({ model: 'unknown/model' }), supabase: mockSupabase(), model, ocr: mockOcr(), onProgress: noop, now, digest }));
  assert.strictEqual(out.result.error.code, 'UNKNOWN_MODEL_PRICING', 'unknown pricing fails closed');
  assert.strictEqual(out.result.error.retryable, false, 'non-retryable');
  assert.strictEqual(bridged, false, 'bridge never ran');
  assert.strictEqual(model.calls.length, 0, 'zero model calls');
}

// Unbounded output ceiling fails closed before any model call.
{
  const store = makeMemoryStore();
  const model = countingModel(); // no maxOutputTokens
  let bridged = false;
  const worker = makeWorker({
    authorizedSupabaseHost: INTENDED_SUPABASE_HOST,
    store,
    bridgeFactory: () => { bridged = true; return { run: async () => okResult() }; },
  });
  const out = await worker.runJob(baseInput(), signal, () => makeRuntimeDeps({ config: baseConfig({ maxOutputTokens: 0 }), supabase: mockSupabase(), model, ocr: mockOcr(), onProgress: noop, now, digest }));
  assert.strictEqual(out.result.error.retryable, false, 'unbounded output fails closed (non-retryable)');
  assert.strictEqual(bridged, false, 'bridge never ran');
  assert.strictEqual(model.calls.length, 0, 'zero model calls');
}

// Model throws without returning usage: the outstanding reservation is preserved
// on pause (no premature release).
{
  const store = makeMemoryStore();
  const model = { calls: [], maxOutputTokens: 8000, async chat() { this.calls.push(1); throw new Error('model crashed mid-flight'); } };
  const worker = makeWorker({
    authorizedSupabaseHost: INTENDED_SUPABASE_HOST,
    store,
    bridgeFactory: (deps) => ({ run: async (input, signal) => { await deps.model.chat('sys', 'x', signal); return okResult(); } }),
  });
  const out = await worker.runJob(baseInput(), signal, depsWith(model));
  assert.strictEqual(out.paused, true, 'ambiguous dispatch pauses');
  const rec = await store.get('j1');
  assert.ok((rec.reservedCostUsd ?? 0) > 0, 'outstanding reservation preserved on pause');
  assert.strictEqual(model.calls.length, 1, 'model dispatched once');
}

// --- Pricing parity: runtime reservation table matches the frozen bridge table ---
{
  const frozen = { 'deepseek/deepseek-v4.1-flash-1214': { inputPerM: 0.27, outputPerM: 1.1 } };
  assert.deepStrictEqual(Object.keys(RUNTIME_MODEL_PRICING).sort(), Object.keys(frozen).sort(), 'same set of models as the frozen bridge table');
  for (const [model, p] of Object.entries(frozen)) {
    assert.deepStrictEqual(RUNTIME_MODEL_PRICING[model], p, `pricing for ${model} matches the frozen bridge`);
  }
  assert.strictEqual(priceForModel('unlisted/model'), undefined, 'unlisted model has no pricing (fail closed)');
}

// --- Cost-bound accuracy: UTF-8 byte bound covers Unicode and complete requests ---
{
  assert.strictEqual(estimateRequestTokens('', ''), 64, 'empty request carries the message-overhead floor');
  assert.strictEqual(estimateRequestTokens('abc', 'def'), 70, 'ASCII: byte length equals char length');
  assert.strictEqual(estimateRequestTokens('汉字', '测试'), 76, 'CJK: 3 bytes per char, not 1');
  assert.strictEqual(estimateRequestTokens('😀', ''), 68, 'emoji: 4 bytes (surrogate pair)');
  assert.ok(estimateRequestTokens('汉字', '') > '汉字'.length + 64, 'byte bound exceeds UTF-16 length for CJK');
}

// --- Invalid pricing (negative / NaN) fails closed before any model call ---
{
  const store = makeMemoryStore();
  const model = reservingModel();
  let bridged = false;
  RUNTIME_MODEL_PRICING['invalid/model'] = { inputPerM: -1, outputPerM: 0.5 };
  try {
    const worker = makeWorker({
      authorizedSupabaseHost: INTENDED_SUPABASE_HOST,
      store,
      bridgeFactory: () => { bridged = true; return { run: async () => okResult() }; },
    });
    const out = await worker.runJob(baseInput({ model: 'invalid/model' }), signal, () => makeRuntimeDeps({ config: baseConfig({ model: 'invalid/model' }), supabase: mockSupabase(), model, ocr: mockOcr(), onProgress: noop, now, digest }));
    assert.strictEqual(out.result.error.retryable, false, 'invalid pricing fails closed');
    assert.strictEqual(bridged, false, 'bridge never ran');
    assert.strictEqual(model.calls.length, 0, 'zero model calls');
  } finally {
    delete RUNTIME_MODEL_PRICING['invalid/model'];
  }
}

// --- Replay reports the historical cumulative cost with zero additional work ---
{
  const store = makeMemoryStore();
  let modelCalls = 0;
  const worker = makeWorker({
    authorizedSupabaseHost: INTENDED_SUPABASE_HOST,
    store,
    bridgeFactory: () => ({ run: async () => { modelCalls++; return okResultWithCost(0.02); } }),
  });
  const a = await worker.runJob(baseInput(), signal, () => validDeps());
  assert.strictEqual(a.cumulativeCostUsd, 0.02, 'first run records the cost');
  const b = await worker.runJob(baseInput(), signal, () => validDeps());
  assert.strictEqual(b.replayed, true, 'replay');
  assert.strictEqual(b.cumulativeCostUsd, 0.02, 'replay reports the historical cumulative cost');
  assert.strictEqual(b.attempts, 1, 'replay reports the historical attempt count');
  assert.strictEqual(modelCalls, 1, 'zero additional model calls on replay');
}

// --- Resume reports historical accounting (no zeroed cumulative cost) ---
{
  const c = clock();
  const store = makeMemoryStore({ leaseMs: 1000, now: c.now });
  const model = countingModel();
  let persistCalls = 0;
  const worker = makeWorker({
    authorizedSupabaseHost: INTENDED_SUPABASE_HOST,
    store,
    bridgeFactory: (deps) => ({ run: async (input, signal) => { await deps.model.chat('sys', 'in', signal); return okResultWithCost(0.02); } }),
    persist: async () => { persistCalls++; if (persistCalls === 1) throw new Error('crash before persist'); },
  });
  const first = await worker.runJob(baseInput(), signal, depsWith(model));
  assert.strictEqual(first.ok, false, 'crash after results');
  c.advance(2000); // lease expires -> checkpoint resumable
  const second = await worker.runJob(baseInput(), signal, depsWith(model));
  assert.strictEqual(second.resumed, true, 'resumed');
  assert.strictEqual(second.cumulativeCostUsd, 0.02, 'resume reports the historical cumulative cost');
  assert.strictEqual(second.attempts, 1, 'resume reports the historical attempt count');
  assert.strictEqual(model.calls.length, 1, 'no duplicate model call on resume');
}

// --- Reservations reconcile exactly once against the final receipt ---
{
  const store = makeMemoryStore();
  const model = reservingModel({ maxOutputTokens: 1000, outputTokens: 1000 });
  const worker = makeWorker({
    authorizedSupabaseHost: INTENDED_SUPABASE_HOST,
    store,
    bridgeFactory: (deps) => ({
      run: async (input, signal) => {
        await deps.model.chat('c', 'x', signal);
        await deps.model.chat('c', 'x', signal);
        return okResultWithCost(0.0022); // 2 calls * $0.0011 actual
      },
    }),
  });
  const out = await worker.runJob(baseInput(), signal, depsWith(model));
  assert.strictEqual(out.cumulativeCostUsd, 0.0022, 'cumulative cost equals the receipt exactly once');
  const rec = await store.get('j1');
  assert.strictEqual(rec.reservedCostUsd ?? 0, 0, 'reservation cleared (not double-counted)');
  assert.strictEqual(rec.cumulativeCostUsd, 0.0022, 'recorded cumulative cost equals the receipt');
}

// --- Budget rejection reconciles the completed calls' cost exactly once ---
{
  const store = makeMemoryStore();
  const model = reservingModel({ maxOutputTokens: 1000, outputTokens: 1000 });
  const worker = makeWorker({
    authorizedSupabaseHost: INTENDED_SUPABASE_HOST,
    store,
    maxCumulativeCostUsd: 0.0025,
    bridgeFactory: (deps) => ({
      run: async (input, signal) => {
        try {
          await deps.model.chat('c', 'x', signal);
          await deps.model.chat('c', 'x', signal);
          await deps.model.chat('c', 'x', signal); // rejected
        } catch (e) { return modelFailed(0.0022, e.message); }
        return okResult();
      },
    }),
  });
  const out = await worker.runJob(baseInput(), signal, depsWith(model));
  assert.strictEqual(out.budgetExhausted, true, 'budget exhausted');
  assert.strictEqual(out.cumulativeCostUsd, 0.0022, 'completed calls cost recorded once');
  const rec = await store.get('j1');
  assert.strictEqual(rec.reservedCostUsd ?? 0, 0, 'reservation cleared after rejection');
  assert.strictEqual(model.calls.length, 2, 'two calls dispatched, third rejected');
}

// --- Multiple successful calls then an ambiguous failure preserve the reservation ---
{
  const store = makeMemoryStore();
  let call = 0;
  const model = {
    calls: [],
    maxOutputTokens: 1000,
    async chat() {
      this.calls.push(1);
      call++;
      if (call >= 3) throw new Error('ambiguous failure on the third call');
      return { text: '{"arguments":[]}', inputTokens: 0, outputTokens: 1000 };
    },
  };
  const worker = makeWorker({
    authorizedSupabaseHost: INTENDED_SUPABASE_HOST,
    store,
    bridgeFactory: (deps) => ({ run: async (input, signal) => {
      await deps.model.chat('c', 'x', signal); // ok
      await deps.model.chat('c', 'x', signal); // ok
      await deps.model.chat('c', 'x', signal); // throws -> ambiguous
      return okResult();
    } }),
  });
  const out = await worker.runJob(baseInput(), signal, depsWith(model));
  assert.strictEqual(out.paused, true, 'ambiguous failure pauses');
  const rec = await store.get('j1');
  assert.ok((rec.reservedCostUsd ?? 0) > 0, 'outstanding reservation preserved on pause');
  assert.strictEqual(model.calls.length, 3, 'three model calls attempted');
}

console.log('All runtime worker tests passed.');
