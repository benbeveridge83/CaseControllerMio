// Injectible job-state and checkpoint store for idempotency, concurrency and
// crash/restart-safe recovery. Implementations must make `claim` atomic and must
// enforce ownership: mutations carry a claim token and are rejected for stale
// owners. See persistentStore.ts for a durable file-backed implementation.

import type { BridgeJobResult } from '../bridge/types.ts';

export type JobStatus = 'in_progress' | 'completed' | 'failed' | 'paused';

export interface JobRecord {
  fingerprint: string;
  status: JobStatus;
  stage?: 'claimed' | 'dispatched' | 'model_done' | 'persisted';
  result?: BridgeJobResult;
  /** Ownership token assigned at claim time. */
  token?: string;
  /** Epoch ms when the current claim began (for lease expiry). */
  claimedAt?: number;
  /** Durable accounting — survives resubmission of a failed job. */
  attempts?: number;
  cumulativeCostUsd?: number;
  retriesDone?: number;
  /**
   * Outstanding conservative cost reservations for in-flight model requests
   * (plus actual cost of completed-but-unfinalized requests in the current
   * attempt). Preserved across restarts so an ambiguous dispatch can never be
   * double-spent; cleared when an attempt is reconciled to its receipt.
   */
  reservedCostUsd?: number;
}

export interface UsageRecord {
  attempts: number;
  cumulativeCostUsd: number;
  retriesDone: number;
}

export class CorruptRecordError extends Error {
  constructor(jobId: string, detail: string) {
    super(`corrupt job record for "${jobId}": ${detail}`);
    this.name = 'CorruptRecordError';
  }
}

export type ClaimResult =
  | { status: 'claimed'; token: string; attempts?: number; cumulativeCostUsd?: number; retriesDone?: number; result?: BridgeJobResult }
  | { status: 'replay'; result: BridgeJobResult; attempts?: number; cumulativeCostUsd?: number }
  | { status: 'paused'; result?: BridgeJobResult; attempts?: number; cumulativeCostUsd?: number; reservedCostUsd?: number }
  | { status: 'resume'; stage: 'model_done' | 'persisted'; result: BridgeJobResult; token: string; attempts?: number; cumulativeCostUsd?: number }
  | { status: 'conflict' }
  | { status: 'busy' }
  | { status: 'corrupt' };

export interface JobStore {
  claim(jobId: string, fingerprint: string): Promise<ClaimResult>;
  get(jobId: string): Promise<JobRecord | null>;
  /** Record that a model request was dispatched (point of no return). Returns false if the token is stale. */
  markDispatched(jobId: string, token: string): Promise<boolean>;
  /** Checkpoint a received model result (and optionally its usage) before persistence. */
  checkpoint(jobId: string, token: string, result: BridgeJobResult, usage?: UsageRecord): Promise<boolean>;
  /** Record that candidate persistence completed. */
  markPersisted(jobId: string, token: string): Promise<boolean>;
  /** Persist cumulative attempts/cost/retries for durable budget accounting. */
  recordUsage(jobId: string, token: string, usage: UsageRecord): Promise<boolean>;
  /** Durably add a conservative cost reservation before dispatching a model request. */
  reserveCost(jobId: string, token: string, amountUsd: number): Promise<boolean>;
  /** Durably release (part of) a reservation after a request returns (floor at 0). */
  releaseReservation(jobId: string, token: string, amountUsd: number): Promise<boolean>;
  /** Clear all outstanding reservations (an attempt is reconciled to its receipt). */
  clearReservation(jobId: string, token: string): Promise<boolean>;
  /** Pause a job whose outcome is ambiguous (no automatic re-execution). */
  pause(jobId: string, token: string, result?: BridgeJobResult): Promise<boolean>;
  /** Record a retryable failure (allows a future re-execution). */
  fail(jobId: string, token: string, result: BridgeJobResult): Promise<boolean>;
  complete(jobId: string, token: string, result: BridgeJobResult): Promise<boolean>;
  /** Release a claim ONLY when no billable work occurred (stage `claimed`). */
  release(jobId: string, token: string): Promise<boolean>;
}

export interface MemoryStoreOptions {
  leaseMs?: number;
  now?: () => number;
}

/** Reference in-memory implementation (also used by tests). */
export function makeMemoryStore(opts: MemoryStoreOptions = {}): JobStore {
  const leaseMs = opts.leaseMs ?? 30000;
  const now = opts.now ?? Date.now;
  const map = new Map<string, JobRecord>();
  let seq = 0;
  const newToken = () => 't' + (++seq);
  return {
    async claim(jobId, fingerprint) {
      const rec = map.get(jobId);
      if (!rec) {
        const token = newToken();
        map.set(jobId, { fingerprint, status: 'in_progress', stage: 'claimed', token, claimedAt: now() });
        return { status: 'claimed', token };
      }
      if (rec.status === 'in_progress') {
        if (rec.fingerprint !== fingerprint) return { status: 'conflict' };
        const expired = now() - (rec.claimedAt ?? 0) > leaseMs;
        if (rec.stage === 'model_done' || rec.stage === 'persisted') {
          if (expired) {
            const token = newToken();
            rec.token = token;
            rec.claimedAt = now();
            return { status: 'resume', stage: rec.stage, result: rec.result as BridgeJobResult, token, attempts: rec.attempts, cumulativeCostUsd: rec.cumulativeCostUsd };
          }
          return { status: 'busy' }; // owner still active — do not take over the checkpoint
        }
        if (expired) {
          if (rec.stage === 'dispatched') {
            // A model was dispatched but never answered -> ambiguous, pause (no re-run).
            // Preserve durable accounting and any outstanding reservation.
            map.set(jobId, { fingerprint: rec.fingerprint, status: 'paused', attempts: rec.attempts, cumulativeCostUsd: rec.cumulativeCostUsd, retriesDone: rec.retriesDone, reservedCostUsd: rec.reservedCostUsd });
            return { status: 'paused' };
          }
          const token = newToken();
          // 'claimed' (no billable work, even if a phantom reservation exists) -> safe takeover and re-run.
          map.set(jobId, { fingerprint, status: 'in_progress', stage: 'claimed', token, claimedAt: now() });
          return { status: 'claimed', token };
        }
        return { status: 'busy' };
      }
      if (rec.fingerprint !== fingerprint) return { status: 'conflict' };
      if (rec.status === 'completed' && rec.result) return { status: 'replay', result: rec.result, attempts: rec.attempts, cumulativeCostUsd: rec.cumulativeCostUsd };
      if (rec.status === 'paused') return { status: 'paused', result: rec.result, attempts: rec.attempts, cumulativeCostUsd: rec.cumulativeCostUsd, reservedCostUsd: rec.reservedCostUsd };
      if (rec.status === 'failed') {
        const token = newToken();
        map.set(jobId, { fingerprint, status: 'in_progress', stage: 'claimed', token, claimedAt: now(), attempts: rec.attempts, cumulativeCostUsd: rec.cumulativeCostUsd, retriesDone: rec.retriesDone });
        return { status: 'claimed', token, attempts: rec.attempts ?? 0, cumulativeCostUsd: rec.cumulativeCostUsd ?? 0, retriesDone: rec.retriesDone ?? 0, result: rec.result };
      }
      return { status: 'conflict' };
    },
    async get(jobId) { return map.get(jobId) ?? null; },
    async markDispatched(jobId, token) {
      const rec = map.get(jobId);
      if (rec && rec.status === 'in_progress' && rec.token === token) {
        if (rec.stage !== 'dispatched') { rec.stage = 'dispatched'; rec.result = undefined; } // new attempt clears the prior checkpoint
        return true;
      }
      return false;
    },
    async checkpoint(jobId, token, result, usage) {
      const rec = map.get(jobId);
      if (rec && rec.status === 'in_progress' && rec.token === token) {
        rec.stage = 'model_done'; rec.result = result;
        if (usage) { rec.attempts = usage.attempts; rec.cumulativeCostUsd = usage.cumulativeCostUsd; rec.retriesDone = usage.retriesDone; }
        rec.reservedCostUsd = 0; // attempt reconciled to its receipt
        return true;
      }
      return false;
    },
    async markPersisted(jobId, token) {
      const rec = map.get(jobId);
      if (rec && rec.status === 'in_progress' && rec.token === token) { rec.stage = 'persisted'; return true; }
      return false;
    },
    async recordUsage(jobId, token, usage) {
      const rec = map.get(jobId);
      if (rec && rec.status === 'in_progress' && rec.token === token) {
        rec.attempts = usage.attempts; rec.cumulativeCostUsd = usage.cumulativeCostUsd; rec.retriesDone = usage.retriesDone;
        rec.reservedCostUsd = 0; // attempt reconciled to its receipt
        return true;
      }
      return false;
    },
    async reserveCost(jobId, token, amountUsd) {
      const rec = map.get(jobId);
      if (rec && rec.status === 'in_progress' && rec.token === token && Number.isFinite(amountUsd) && amountUsd >= 0) {
        rec.reservedCostUsd = (rec.reservedCostUsd ?? 0) + amountUsd;
        return true;
      }
      return false;
    },
    async releaseReservation(jobId, token, amountUsd) {
      const rec = map.get(jobId);
      if (rec && rec.status === 'in_progress' && rec.token === token && Number.isFinite(amountUsd) && amountUsd >= 0) {
        rec.reservedCostUsd = Math.max(0, (rec.reservedCostUsd ?? 0) - amountUsd);
        return true;
      }
      return false;
    },
    async clearReservation(jobId, token) {
      const rec = map.get(jobId);
      if (rec && rec.status === 'in_progress' && rec.token === token) { rec.reservedCostUsd = 0; return true; }
      return false;
    },
    async pause(jobId, token, result) {
      const rec = map.get(jobId);
      if (rec && rec.token === token) { map.set(jobId, { fingerprint: rec.fingerprint, status: 'paused', result, attempts: rec.attempts, cumulativeCostUsd: rec.cumulativeCostUsd, retriesDone: rec.retriesDone, reservedCostUsd: rec.reservedCostUsd }); return true; }
      return false;
    },
    async fail(jobId, token, result) {
      const rec = map.get(jobId);
      if (rec && rec.token === token) { map.set(jobId, { fingerprint: rec.fingerprint, status: 'failed', result, attempts: rec.attempts, cumulativeCostUsd: rec.cumulativeCostUsd, retriesDone: rec.retriesDone, reservedCostUsd: rec.reservedCostUsd }); return true; }
      return false;
    },
    async complete(jobId, token, result) {
      const rec = map.get(jobId);
      if (rec && rec.token === token) { map.set(jobId, { fingerprint: rec.fingerprint, status: 'completed', result, attempts: rec.attempts, cumulativeCostUsd: rec.cumulativeCostUsd, retriesDone: rec.retriesDone, reservedCostUsd: rec.reservedCostUsd }); return true; }
      return false;
    },
    async release(jobId, token) {
      const rec = map.get(jobId);
      if (rec && rec.status === 'in_progress' && rec.token === token && rec.stage === 'claimed') { map.delete(jobId); return true; }
      return false;
    },
  };
}


