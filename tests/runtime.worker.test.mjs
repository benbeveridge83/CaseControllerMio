// Offline tests for the runtime worker + adapter, wrapping the frozen bridge
// pipeline with synthetic adapters only. No network, no secrets, no real records.
//   node --experimental-strip-types tests/runtime.worker.test.mjs

import assert from 'node:assert';
import { makeWorker } from '../lib/runtime/worker.ts';
import { makeRuntimeDeps } from '../lib/runtime/adapters.ts';
import { INTENDED_SUPABASE_HOST } from '../lib/bridge/config.ts';
import { mockSupabase, mockDeepSeek, mockOcr } from '../lib/bridge/mocks.ts';
import { makeMemoryStore } from '../lib/runtime/store.ts';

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
  assert.strictEqual(b.attempts, 0, 'replay performs zero attempts');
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
  const store = makeMemoryStore();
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
  const second = await worker.runJob(baseInput(), signal, depsWith(model));
  assert.strictEqual(second.ok, true, 'resume completes');
  assert.strictEqual(second.resumed, true, 'resumed from checkpoint');
  assert.strictEqual(model.calls.length, 1, 'no duplicate model call on resume');
  assert.strictEqual(writes, 1, 'persisted once (on resume)');
}

// --- Crash after persistence before completion: recover without duplicate write ---
{
  const base = makeMemoryStore();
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
  const second = await worker.runJob(baseInput(), signal, depsWith(model));
  assert.strictEqual(second.ok, true, 'recovered');
  assert.strictEqual(second.resumed, true, 'resumed from persisted checkpoint');
  assert.strictEqual(model.calls.length, 1, 'no duplicate model call');
  assert.strictEqual(writes, 1, 'no duplicate candidate write');
}

// --- Worker restart with shared job storage: checkpoints survive instances ---
{
  const store = makeMemoryStore();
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
  const second = await workerB.runJob(baseInput(), signal, depsWith(model));
  assert.strictEqual(second.ok, true, 'worker B resumes from the shared checkpoint');
  assert.strictEqual(second.resumed, true, 'resumed');
  assert.strictEqual(model.calls.length, 1, 'checkpoint preserved across worker instances');
  assert.strictEqual(writes, 1, 'no duplicate write across restart');
}

console.log('All runtime worker tests passed.');
