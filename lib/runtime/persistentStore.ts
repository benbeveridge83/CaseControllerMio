// Durable file-backed job store. Survives process restarts by persisting one JSON
// file per jobId. Enforces ownership via claim tokens and reclaims stale claims via
// a lease so a worker that died mid-job is recovered (pause/resume/takeover) rather
// than leaving the job permanently in_progress.

import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { BridgeJobResult } from '../bridge/types.ts';
import { CorruptRecordError, type JobRecord, type JobStore } from './store.ts';
import { makeFileLock } from './fileLock.ts';

export interface PersistentStoreOptions {
  directory: string;
  /** How long a claim may be held before another worker may take it over. */
  leaseMs?: number;
  /** How long an operation lock may be held before another worker may recover it. */
  lockTtlMs?: number;
  /** Injectable clock (tests advance it to simulate lease expiry). */
  now?: () => number;
}

export function makePersistentJobStore(opts: PersistentStoreOptions): JobStore {
  const leaseMs = opts.leaseMs ?? 30000;
  const now = opts.now ?? Date.now;
  let seq = 0;
  const newToken = () => 't' + (++seq) + '-' + Math.random().toString(36).slice(2, 10);

  const fileFor = (jobId: string) => {
    if (!/^[a-zA-Z0-9._-]{1,256}$/.test(jobId)) throw new Error('invalid job id: ' + jobId);
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(jobId)) throw new Error('invalid job id (Windows reserved): ' + jobId);
    return path.join(opts.directory, jobId + '.json');
  };

  function isValidRecord(r: unknown): r is JobRecord {
    if (!r || typeof r !== 'object') return false;
    const rec = r as any;
    if (typeof rec.fingerprint !== 'string') return false;
    if (rec.reservedCostUsd !== undefined && (typeof rec.reservedCostUsd !== 'number' || !Number.isFinite(rec.reservedCostUsd) || rec.reservedCostUsd < 0)) return false;
    if (rec.status === 'in_progress') {
      if (!['claimed', 'dispatched', 'model_done', 'persisted'].includes(rec.stage)) return false;
      if (typeof rec.token !== 'string' || rec.token.length === 0) return false;
      if (typeof rec.claimedAt !== 'number') return false;
      if ((rec.stage === 'model_done' || rec.stage === 'persisted') && !rec.result) return false;
      return true;
    }
    if (!['completed', 'failed', 'paused'].includes(rec.status)) return false;
    if (rec.stage !== undefined) return false;
    if (rec.token !== undefined) return false;
    if (rec.claimedAt !== undefined) return false;
    if (rec.status === 'completed' && !rec.result) return false;
    return true;
  }

  async function read(jobId: string): Promise<JobRecord | null> {
    let raw: string;
    try {
      raw = await fs.readFile(fileFor(jobId), 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; // only a confirmed absence is "missing"
      throw new CorruptRecordError(jobId, 'read failed');
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new CorruptRecordError(jobId, 'malformed JSON');
    }
    if (!isValidRecord(parsed)) throw new CorruptRecordError(jobId, 'invalid schema');
    return parsed;
  }

  // Per-job operation lock (token + TTL) shared by claim and every mutation so that
  // ownership validation and each state transition happen in one protected operation.
  const lock = makeFileLock({ directory: opts.directory, lockTtlMs: opts.lockTtlMs, now });

  async function write(jobId: string, rec: JobRecord): Promise<void> {
    await fs.mkdir(opts.directory, { recursive: true });
    const tmp = fileFor(jobId) + '.tmp';
    await fs.writeFile(tmp, JSON.stringify(rec), 'utf8');
    await fs.rename(tmp, fileFor(jobId)); // atomic on POSIX; best-effort on Windows
  }

  const owned = (rec: JobRecord | null, token: string) => !!rec && rec.status === 'in_progress' && rec.token === token;

  return {
    async claim(jobId, fingerprint) {
      return lock.withLock(jobId, async () => {
        let rec: JobRecord | null;
        try {
          rec = await read(jobId);
        } catch (e) {
          if (e instanceof CorruptRecordError) return { status: 'corrupt' as const };
          throw e;
        }
        if (!rec) {
          const token = newToken();
          await write(jobId, { fingerprint, status: 'in_progress', stage: 'claimed', token, claimedAt: now() });
          return { status: 'claimed', token };
        }
        if (rec.fingerprint !== fingerprint) return { status: 'conflict' };
        if (rec.status === 'in_progress') {
          const expired = now() - (rec.claimedAt ?? 0) > leaseMs;
          if (rec.stage === 'model_done' || rec.stage === 'persisted') {
            if (expired) {
              const token = newToken();
              rec.token = token;
              rec.claimedAt = now();
              await write(jobId, rec);
              return { status: 'resume', stage: rec.stage, result: rec.result as BridgeJobResult, token, attempts: rec.attempts, cumulativeCostUsd: rec.cumulativeCostUsd };
            }
            return { status: 'busy' };
          }
          if (expired) {
            if (rec.stage === 'dispatched') {
              // A model was dispatched but never answered -> ambiguous, pause (no re-run).
              // Preserve durable accounting and any outstanding reservation.
              await write(jobId, { fingerprint: rec.fingerprint, status: 'paused', attempts: rec.attempts, cumulativeCostUsd: rec.cumulativeCostUsd, retriesDone: rec.retriesDone, reservedCostUsd: rec.reservedCostUsd });
              return { status: 'paused' };
            }
            // 'claimed' (no billable work, even if a phantom reservation exists) -> safe takeover and re-run.
            const token = newToken();
            await write(jobId, { fingerprint, status: 'in_progress', stage: 'claimed', token, claimedAt: now() });
            return { status: 'claimed', token };
          }
          return { status: 'busy' };
        }
        if (rec.status === 'completed' && rec.result) return { status: 'replay', result: rec.result, attempts: rec.attempts, cumulativeCostUsd: rec.cumulativeCostUsd };
        if (rec.status === 'paused') return { status: 'paused', result: rec.result, attempts: rec.attempts, cumulativeCostUsd: rec.cumulativeCostUsd, reservedCostUsd: rec.reservedCostUsd };
        if (rec.status === 'failed') {
          const token = newToken();
          await write(jobId, { fingerprint, status: 'in_progress', stage: 'claimed', token, claimedAt: now(), attempts: rec.attempts, cumulativeCostUsd: rec.cumulativeCostUsd, retriesDone: rec.retriesDone });
          return { status: 'claimed', token, attempts: rec.attempts ?? 0, cumulativeCostUsd: rec.cumulativeCostUsd ?? 0, retriesDone: rec.retriesDone ?? 0, result: rec.result };
        }
        return { status: 'conflict' };
      });
    },
    async get(jobId) {
      try { return await read(jobId); } catch (e) { if (e instanceof CorruptRecordError) return null; throw e; }
    },
    async markDispatched(jobId, token) {
      return lock.withLock(jobId, async () => {
        const rec = await read(jobId);
        if (owned(rec, token)) {
          if (rec!.stage !== 'dispatched') { rec!.stage = 'dispatched'; rec!.result = undefined; await write(jobId, rec!); } // new attempt clears the prior checkpoint
          return true;
        }
        return false;
      });
    },
    async checkpoint(jobId, token, result, usage) {
      return lock.withLock(jobId, async () => {
        const rec = await read(jobId);
        if (owned(rec, token)) {
          rec!.stage = 'model_done'; rec!.result = result;
          if (usage) { rec!.attempts = usage.attempts; rec!.cumulativeCostUsd = usage.cumulativeCostUsd; rec!.retriesDone = usage.retriesDone; }
          rec!.reservedCostUsd = 0; // attempt reconciled to its receipt
          await write(jobId, rec!); return true;
        }
        return false;
      });
    },
    async markPersisted(jobId, token) {
      return lock.withLock(jobId, async () => {
        const rec = await read(jobId);
        if (owned(rec, token)) { rec!.stage = 'persisted'; await write(jobId, rec!); return true; }
        return false;
      });
    },
    async recordUsage(jobId, token, usage) {
      return lock.withLock(jobId, async () => {
        const rec = await read(jobId);
        if (owned(rec, token)) { rec!.attempts = usage.attempts; rec!.cumulativeCostUsd = usage.cumulativeCostUsd; rec!.retriesDone = usage.retriesDone; rec!.reservedCostUsd = 0; await write(jobId, rec!); return true; }
        return false;
      });
    },
    async reserveCost(jobId, token, amountUsd) {
      return lock.withLock(jobId, async () => {
        const rec = await read(jobId);
        if (owned(rec, token) && Number.isFinite(amountUsd) && amountUsd >= 0) { rec!.reservedCostUsd = (rec!.reservedCostUsd ?? 0) + amountUsd; await write(jobId, rec!); return true; }
        return false;
      });
    },
    async releaseReservation(jobId, token, amountUsd) {
      return lock.withLock(jobId, async () => {
        const rec = await read(jobId);
        if (owned(rec, token) && Number.isFinite(amountUsd) && amountUsd >= 0) { rec!.reservedCostUsd = Math.max(0, (rec!.reservedCostUsd ?? 0) - amountUsd); await write(jobId, rec!); return true; }
        return false;
      });
    },
    async clearReservation(jobId, token) {
      return lock.withLock(jobId, async () => {
        const rec = await read(jobId);
        if (owned(rec, token)) { rec!.reservedCostUsd = 0; await write(jobId, rec!); return true; }
        return false;
      });
    },
    async pause(jobId, token, result) {
      return lock.withLock(jobId, async () => {
        const rec = await read(jobId);
        if (rec && rec.token === token) { await write(jobId, { fingerprint: rec.fingerprint, status: 'paused', result, attempts: rec.attempts, cumulativeCostUsd: rec.cumulativeCostUsd, retriesDone: rec.retriesDone, reservedCostUsd: rec.reservedCostUsd }); return true; }
        return false;
      });
    },
    async fail(jobId, token, result) {
      return lock.withLock(jobId, async () => {
        const rec = await read(jobId);
        if (rec && rec.token === token) { await write(jobId, { fingerprint: rec.fingerprint, status: 'failed', result, attempts: rec.attempts, cumulativeCostUsd: rec.cumulativeCostUsd, retriesDone: rec.retriesDone, reservedCostUsd: rec.reservedCostUsd }); return true; }
        return false;
      });
    },
    async complete(jobId, token, result) {
      return lock.withLock(jobId, async () => {
        const rec = await read(jobId);
        if (rec && rec.token === token) { await write(jobId, { fingerprint: rec.fingerprint, status: 'completed', result, attempts: rec.attempts, cumulativeCostUsd: rec.cumulativeCostUsd, retriesDone: rec.retriesDone, reservedCostUsd: rec.reservedCostUsd }); return true; }
        return false;
      });
    },
    async release(jobId, token) {
      return lock.withLock(jobId, async () => {
        const rec = await read(jobId);
        if (owned(rec, token) && rec!.stage === 'claimed') { await fs.rm(fileFor(jobId), { force: true }); return true; }
        return false;
      });
    },
  };
}
