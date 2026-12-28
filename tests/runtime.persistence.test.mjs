// Durable-recovery tests for the persistent job store + worker. Synthetic fixtures
// only: a file-backed store in a temp directory simulates process restarts, and a
// controllable clock simulates lease expiry. No network, no secrets, no real records.
//   node --experimental-strip-types tests/runtime.persistence.test.mjs

import assert from 'node:assert';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeWorker } from '../lib/runtime/worker.ts';
import { makeRuntimeDeps } from '../lib/runtime/adapters.ts';
import { makePersistentJobStore } from '../lib/runtime/persistentStore.ts';
import { makeFileLock } from '../lib/runtime/fileLock.ts';
import { INTENDED_SUPABASE_HOST } from '../lib/bridge/config.ts';
import { mockSupabase, mockOcr } from '../lib/bridge/mocks.ts';

const now = () => 1_700_000_000_000;
const digest = async (d) => Array.from(new Uint8Array(d)).reduce((s, b) => s + b.toString(16).padStart(2, '0'), '');
const noop = () => {};

function baseConfig() {
  return {
    supabaseUrl: `https://${INTENDED_SUPABASE_HOST}`, hasSupabaseCredential: true, hasGatewayCredential: true,
    hasOcrService: true, intendedSupabaseHost: INTENDED_SUPABASE_HOST, model: 'deepseek/deepseek-v4.1-flash-1214',
    maxSourceChars: 400000, maxOutputTokens: 8000, reasoningEffort: 'low',
  };
}

function baseInput() {
  return {
    jobId: 'j1', mediaVersionId: 'mv1', docketNo: '05-00-00001-CV', opinionId: 'cl-1',
    sourceUrl: 'https://search.txcourts.gov/brief.pdf', expectedSha256: null, expectedPageCount: null,
    priorRulings: [], model: 'deepseek/deepseek-v4.1-flash-1214',
    budget: { maxCostUsd: 1, maxTokens: 100000, maxChunks: 8, maxSeconds: 60 },
  };
}

const signal = { cancelled: false, throwIfCancelled() { if (this.cancelled) throw new Error('cancelled'); } };

function clock(initial = 0) { let t = initial; return { now: () => t, advance: (ms) => { t += ms; } }; }

function countingModel() {
  const calls = [];
  return {
    calls,
    async chat(system, input, signal) { signal.throwIfCancelled(); calls.push(1); return { text: '{"arguments":[]}', inputTokens: 0, outputTokens: 0 }; },
  };
}

function depsWith(model) {
  return () => makeRuntimeDeps({ config: baseConfig(), supabase: mockSupabase(), model, ocr: mockOcr(), onProgress: noop, now, digest });
}

function okResult() {
  return {
    jobId: 'j1', status: 'completed', arguments: [], coverageNote: 'chunks=1',
    receipt: { jobId: 'j1', model: 'deepseek/deepseek-v4.1-flash-1214', status: 'completed', inputTokens: 10, outputTokens: 5, estCostUsd: 0.00001, costStatus: 'estimated', elapsedMs: 0, chunks: 1, ocrPages: 0, totalArguments: 0, quoteValidCount: 0, startedAt: 'x', finishedAt: 'x' },
  };
}

function crashBridge({ dispatch, crash }) {
  return (deps) => ({ run: async () => { if (dispatch) await deps.model.chat('sys', 'in', signal); if (crash) throw new Error('crash'); return okResult(); } });
}

// --- Completed job survives a store/process restart (replay, no re-model) ---
{
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mio-persist-'));
  const c = clock();
  const model = countingModel();
  const workerA = makeWorker({ authorizedSupabaseHost: INTENDED_SUPABASE_HOST, store: makePersistentJobStore({ directory: dir, now: c.now }), bridgeFactory: crashBridge({ dispatch: true, crash: false }) });
  const r1 = await workerA.runJob(baseInput(), signal, depsWith(model));
  assert.strictEqual(r1.ok, true, 'first run completes');
  const workerB = makeWorker({ authorizedSupabaseHost: INTENDED_SUPABASE_HOST, store: makePersistentJobStore({ directory: dir, now: c.now }), bridgeFactory: crashBridge({ dispatch: true, crash: false }) });
  const r2 = await workerB.runJob(baseInput(), signal, depsWith(model));
  assert.strictEqual(r2.ok, true, 'restart replays');
  assert.strictEqual(r2.replayed, true, 'replay from durable store');
  assert.strictEqual(model.calls.length, 1, 'no duplicate model call across restart');
}

// --- Model response lost before checkpoint: dispatched + lease expiry -> pause ---
{
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mio-persist-'));
  const c = clock();
  const fp = 'fp-1';
  const store = makePersistentJobStore({ directory: dir, leaseMs: 1000, now: c.now });
  const claim = await store.claim('j1', fp);
  await store.markDispatched('j1', claim.token);
  c.advance(2000);
  const store2 = makePersistentJobStore({ directory: dir, leaseMs: 1000, now: c.now });
  const claim2 = await store2.claim('j1', fp);
  assert.strictEqual(claim2.status, 'paused', 'dispatched-but-lost response pauses on takeover');
}

// --- Candidate write succeeds but markPersisted lost: idempotent persist, no duplicate ---
{
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mio-persist-'));
  const c = clock();
  const model = countingModel();
  let writes = 0;
  const persisted = new Set();
  const persist = async (result) => { if (!persisted.has(result.jobId)) { persisted.add(result.jobId); writes++; } };
  const base = makePersistentJobStore({ directory: dir, leaseMs: 1000, now: c.now });
  let markCalls = 0;
  const storeA = {
    ...base,
    async markPersisted(jobId, token) { markCalls++; if (markCalls === 1) throw new Error('markPersisted lost'); return base.markPersisted(jobId, token); },
  };
  const workerA = makeWorker({ authorizedSupabaseHost: INTENDED_SUPABASE_HOST, store: storeA, bridgeFactory: crashBridge({ dispatch: true, crash: false }), persist });
  const r1 = await workerA.runJob(baseInput(), signal, depsWith(model));
  assert.strictEqual(r1.ok, false, 'crash after write (ack lost)');
  c.advance(2000); // lease expiry so the model_done checkpoint is resumable
  const workerB = makeWorker({ authorizedSupabaseHost: INTENDED_SUPABASE_HOST, store: makePersistentJobStore({ directory: dir, leaseMs: 1000, now: c.now }), bridgeFactory: crashBridge({ dispatch: true, crash: false }), persist });
  const r2 = await workerB.runJob(baseInput(), signal, depsWith(model));
  assert.strictEqual(r2.ok, true, 'resume completes');
  assert.strictEqual(r2.resumed, true, 'resumed');
  assert.strictEqual(model.calls.length, 1, 'no duplicate model call');
  assert.strictEqual(writes, 1, 'idempotent persist -> no duplicate candidate records');
}

// --- Stale worker write rejected after lease takeover by a competing worker ---
{
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mio-persist-'));
  const c = clock();
  const fp = 'fp-1';
  const store = makePersistentJobStore({ directory: dir, leaseMs: 1000, now: c.now });
  const claim1 = await store.claim('j1', fp);
  c.advance(2000);
  const store2 = makePersistentJobStore({ directory: dir, leaseMs: 1000, now: c.now });
  const claim2 = await store2.claim('j1', fp);
  assert.strictEqual(claim2.status, 'claimed', 'stale claimed job taken over');
  assert.notStrictEqual(claim2.token, claim1.token, 'new owner token');
  assert.strictEqual(await store2.markDispatched('j1', claim1.token), false, 'stale worker write rejected');
  assert.strictEqual(await store2.markDispatched('j1', claim2.token), true, 'current owner write accepted');
}

// --- Paused state + result survive restart ---
{
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mio-persist-'));
  const c = clock();
  const fp = 'fp-1';
  const store = makePersistentJobStore({ directory: dir, now: c.now });
  const claim = await store.claim('j1', fp);
  const result = okResult();
  await store.pause('j1', claim.token, result);
  const store2 = makePersistentJobStore({ directory: dir, now: c.now });
  const claim2 = await store2.claim('j1', fp);
  assert.strictEqual(claim2.status, 'paused', 'paused state survives restart');
  assert.deepStrictEqual(claim2.result, result, 'paused result survives restart');
}

// --- Multi-call characterization (draft + review) interruption pauses, no auto-repeat ---
{
  const store = makePersistentJobStore({ directory: await fs.mkdtemp(path.join(os.tmpdir(), 'mio-persist-')), now: () => 0 });
  const model = countingModel();
  const worker = makeWorker({
    authorizedSupabaseHost: INTENDED_SUPABASE_HOST,
    store,
    bridgeFactory: (deps) => ({ run: async () => {
      await deps.model.chat('draft', 'in', signal);
      await deps.model.chat('review', 'in', signal);
      throw new Error('crash after review dispatch');
    } }),
  });
  const out = await worker.runJob(baseInput(), signal, depsWith(model));
  assert.strictEqual(out.paused, true, 'crash after multi-call dispatch pauses');
  assert.strictEqual(model.calls.length, 2, 'both draft and review were dispatched');
}

// --- Concurrent claims: exactly one caller acquires ownership ---
{
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mio-persist-'));
  const fp = 'fp-1';
  const store1 = makePersistentJobStore({ directory: dir, now: () => 0 });
  const store2 = makePersistentJobStore({ directory: dir, now: () => 0 });
  const [c1, c2] = await Promise.all([store1.claim('j1', fp), store2.claim('j1', fp)]);
  const claimed = [c1, c2].filter((c) => c.status === 'claimed');
  const busy = [c1, c2].filter((c) => c.status === 'busy');
  assert.strictEqual(claimed.length, 1, 'exactly one caller acquires ownership');
  assert.strictEqual(busy.length, 1, 'the other caller sees busy');
}

// --- Corrupt record fails closed and is never overwritten ---
{
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mio-persist-'));
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'j1.json'), 'not-json', 'utf8');
  const store = makePersistentJobStore({ directory: dir, now: () => 0 });
  const claim = await store.claim('j1', 'fp-1');
  assert.strictEqual(claim.status, 'corrupt', 'corrupt record fails closed');
  const raw = await fs.readFile(path.join(dir, 'j1.json'), 'utf8');
  assert.strictEqual(raw, 'not-json', 'corrupt record is not overwritten');
}

// --- Worker surfaces a corrupt record as an explicit error ---
{
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mio-persist-'));
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'j1.json'), 'not-json', 'utf8');
  const store = makePersistentJobStore({ directory: dir, now: () => 0 });
  const worker = makeWorker({ authorizedSupabaseHost: INTENDED_SUPABASE_HOST, store, bridgeFactory: crashBridge({ dispatch: false, crash: false }) });
  const out = await worker.runJob(baseInput(), signal, depsWith(countingModel()));
  assert.strictEqual(out.ok, false, 'corrupt record -> error');
  assert.strictEqual(out.reason, 'error', 'error reason');
}

// --- Stale store lock fails closed; explicit reconcile then succeeds ---
{
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mio-persist-'));
  const c = clock();
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'j1.lock'), JSON.stringify({ token: 'dead', at: 0 }), 'utf8');
  c.advance(2000); // lock TTL expired
  const store = makePersistentJobStore({ directory: dir, lockTtlMs: 1000, now: c.now });
  let threw = false;
  try { await store.claim('j1', 'fp-1'); } catch (e) { threw = e.name === 'StaleLockError'; }
  assert.strictEqual(threw, true, 'stale lock fails closed (no auto-removal)');
  await makeFileLock({ directory: dir, lockTtlMs: 1000, now: c.now }).reconcile('j1'); // explicit reconciliation
  const claim = await store.claim('j1', 'fp-1');
  assert.strictEqual(claim.status, 'claimed', 'claim succeeds after explicit reconciliation');
}

// --- Slow holder exceeding TTL is not preempted (no double ownership) ---
{
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mio-persist-'));
  const c = clock();
  const lock = makeFileLock({ directory: dir, lockTtlMs: 1000, now: c.now });
  const tokenA = await lock.acquire('j1');
  c.advance(2000); // A is slow and now exceeds TTL but is still running
  let threw = false;
  try { await lock.acquire('j1'); } catch (e) { threw = e.name === 'StaleLockError'; }
  assert.strictEqual(threw, true, 'slow holder not preempted (fail closed)');
  await lock.release('j1', tokenA); // A finishes
  const tokenB = await lock.acquire('j1');
  assert.ok(tokenB, 'acquire succeeds after the slow holder releases');
  await lock.release('j1', tokenB);
}

// --- Stale owner cannot delete a newer owner's lock ---
{
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mio-persist-'));
  const c = clock();
  const lock = makeFileLock({ directory: dir, lockTtlMs: 1000, now: c.now });
  const tokenA = await lock.acquire('j1');
  c.advance(2000); // A abandoned/stale
  await lock.reconcile('j1'); // explicit reconciliation
  const tokenB = await lock.acquire('j1'); // newer owner
  await lock.release('j1', tokenA); // stale owner attempts release
  const holder = await lock.inspect('j1');
  assert.ok(holder && holder.token === tokenB, 'stale release did not remove the newer lock');
  await lock.release('j1', tokenB);
}

// --- Interrupted write: orphaned temp file ignored, completed record intact ---
{
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mio-persist-'));
  const c = clock();
  const store = makePersistentJobStore({ directory: dir, now: c.now });
  const claim = await store.claim('j1', 'fp-1');
  await store.complete('j1', claim.token, okResult());
  await fs.writeFile(path.join(dir, 'j1.json.tmp'), '{"partial', 'utf8'); // crash before rename
  const claim2 = await store.claim('j1', 'fp-1');
  assert.strictEqual(claim2.status, 'replay', 'orphaned tmp ignored; completed record intact');
}

// --- Incomplete record fails closed ---
{
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mio-persist-'));
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'j1.json'), JSON.stringify({ fingerprint: 'fp', status: 'in_progress', stage: 'claimed' }), 'utf8');
  const store = makePersistentJobStore({ directory: dir, now: () => 0 });
  const claim = await store.claim('j1', 'fp');
  assert.strictEqual(claim.status, 'corrupt', 'incomplete record rejected (missing token/claimedAt)');
}

// --- Path traversal job id rejected ---
{
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mio-persist-'));
  const store = makePersistentJobStore({ directory: dir, now: () => 0 });
  let threw = false;
  try { await store.claim('../evil', 'fp'); } catch (e) { threw = true; }
  assert.strictEqual(threw, true, 'path traversal job id rejected');
}

// --- Windows reserved filename rejected ---
{
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mio-persist-'));
  const store = makePersistentJobStore({ directory: dir, now: () => 0 });
  let threw = false;
  try { await store.claim('CON', 'fp'); } catch (e) { threw = true; }
  assert.strictEqual(threw, true, 'Windows reserved filename rejected');
}

// --- Crash after reservation but before dispatch: phantom reservation released on takeover ---
{
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mio-persist-'));
  const c = clock();
  const fp = 'fp-1';
  const store = makePersistentJobStore({ directory: dir, leaseMs: 1000, now: c.now });
  const claim = await store.claim('j1', fp);
  await store.reserveCost('j1', claim.token, 0.05); // reservation durably recorded, no dispatch
  c.advance(2000);
  const store2 = makePersistentJobStore({ directory: dir, leaseMs: 1000, now: c.now });
  const claim2 = await store2.claim('j1', fp);
  assert.strictEqual(claim2.status, 'claimed', 'reserved-but-never-dispatched claim is safe to re-run');
  const rec = await store2.get('j1');
  assert.strictEqual(rec.reservedCostUsd ?? 0, 0, 'phantom reservation released on takeover');
}

// --- Crash after dispatch but before reconciliation: reservation preserved on pause ---
{
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mio-persist-'));
  const c = clock();
  const fp = 'fp-1';
  const store = makePersistentJobStore({ directory: dir, leaseMs: 1000, now: c.now });
  const claim = await store.claim('j1', fp);
  await store.reserveCost('j1', claim.token, 0.05);
  await store.markDispatched('j1', claim.token);
  c.advance(2000);
  const store2 = makePersistentJobStore({ directory: dir, leaseMs: 1000, now: c.now });
  const claim2 = await store2.claim('j1', fp);
  assert.strictEqual(claim2.status, 'paused', 'dispatched-but-unreconciled reservation pauses');
  const rec = await store2.get('j1');
  assert.ok(Math.abs((rec.reservedCostUsd ?? 0) - 0.05) < 1e-12, 'outstanding reservation preserved on pause');
}

// --- Reconciling an attempt clears the outstanding reservation (no double count) ---
{
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mio-persist-'));
  const store = makePersistentJobStore({ directory: dir, now: () => 0 });
  const claim = await store.claim('j1', 'fp-1');
  await store.reserveCost('j1', claim.token, 0.05);
  await store.recordUsage('j1', claim.token, { attempts: 1, cumulativeCostUsd: 0.01, retriesDone: 0 });
  const rec = await store.get('j1');
  assert.strictEqual(rec.reservedCostUsd ?? 0, 0, 'recordUsage clears the outstanding reservation');
  assert.strictEqual(rec.cumulativeCostUsd, 0.01, 'receipt cost recorded once, not twice');
}

// --- checkpoint (successful attempt) also clears the outstanding reservation ---
{
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mio-persist-'));
  const store = makePersistentJobStore({ directory: dir, now: () => 0 });
  const claim = await store.claim('j1', 'fp-1');
  await store.reserveCost('j1', claim.token, 0.05);
  await store.checkpoint('j1', claim.token, okResult(), { attempts: 1, cumulativeCostUsd: 0.01, retriesDone: 0 });
  const rec = await store.get('j1');
  assert.strictEqual(rec.reservedCostUsd ?? 0, 0, 'checkpoint clears the reservation');
  assert.strictEqual(rec.cumulativeCostUsd, 0.01, 'receipt cost recorded once');
}

console.log('All persistence tests passed.');
