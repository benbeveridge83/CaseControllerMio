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
}

export class CorruptRecordError extends Error {
  constructor(jobId: string, detail: string) {
    super(`corrupt job record for "${jobId}": ${detail}`);
    this.name = 'CorruptRecordError';
  }
}

export type ClaimResult =
  | { status: 'claimed'; token: string }
  | { status: 'replay'; result: BridgeJobResult }
  | { status: 'paused'; result?: BridgeJobResult }
  | { status: 'resume'; stage: 'model_done' | 'persisted'; result: BridgeJobResult; token: string }
  | { status: 'conflict' }
  | { status: 'busy' }
  | { status: 'corrupt' };

export interface JobStore {
  claim(jobId: string, fingerprint: string): Promise<ClaimResult>;
  get(jobId: string): Promise<JobRecord | null>;
  /** Record that a model request was dispatched (point of no return). Returns false if the token is stale. */
  markDispatched(jobId: string, token: string): Promise<boolean>;
  /** Checkpoint a received model result before candidate persistence. */
  checkpoint(jobId: string, token: string, result: BridgeJobResult): Promise<boolean>;
  /** Record that candidate persistence completed. */
  markPersisted(jobId: string, token: string): Promise<boolean>;
  /** Pause a job whose outcome is ambiguous (no automatic re-execution). */
  pause(jobId: string, token: string, result?: BridgeJobResult): Promise<boolean>;
  /** Record a retryable failure (allows a future re-execution). */
  fail(jobId: string, token: string, result: BridgeJobResult): Promise<boolean>;
  complete(jobId: string, token: string, result: BridgeJobResult): Promise<boolean>;
  /** Release a claim ONLY when no billable work occurred (stage `claimed`). */
  release(jobId: string, token: string): Promise<boolean>;
}

/** Reference in-memory implementation (also used by tests). */
export function makeMemoryStore(): JobStore {
  const map = new Map<string, JobRecord>();
  let seq = 0;
  const newToken = () => 't' + (++seq);
  return {
    async claim(jobId, fingerprint) {
      const rec = map.get(jobId);
      if (!rec) {
        const token = newToken();
        map.set(jobId, { fingerprint, status: 'in_progress', stage: 'claimed', token });
        return { status: 'claimed', token };
      }
      if (rec.status === 'in_progress') {
        if (rec.fingerprint !== fingerprint) return { status: 'conflict' };
        if (rec.stage === 'model_done' || rec.stage === 'persisted') {
          const token = newToken();
          rec.token = token;
          return { status: 'resume', stage: rec.stage, result: rec.result as BridgeJobResult, token };
        }
        return { status: 'busy' };
      }
      if (rec.fingerprint !== fingerprint) return { status: 'conflict' };
      if (rec.status === 'completed' && rec.result) return { status: 'replay', result: rec.result };
      if (rec.status === 'paused') return { status: 'paused', result: rec.result };
      if (rec.status === 'failed') {
        const token = newToken();
        map.set(jobId, { fingerprint, status: 'in_progress', stage: 'claimed', token });
        return { status: 'claimed', token };
      }
      return { status: 'conflict' };
    },
    async get(jobId) { return map.get(jobId) ?? null; },
    async markDispatched(jobId, token) {
      const rec = map.get(jobId);
      if (rec && rec.status === 'in_progress' && rec.token === token) {
        if (rec.stage === 'claimed') rec.stage = 'dispatched';
        return true; // already dispatched or transitioned; multi-call jobs dispatch more than once
      }
      return false;
    },
    async checkpoint(jobId, token, result) {
      const rec = map.get(jobId);
      if (rec && rec.status === 'in_progress' && rec.token === token) { rec.stage = 'model_done'; rec.result = result; return true; }
      return false;
    },
    async markPersisted(jobId, token) {
      const rec = map.get(jobId);
      if (rec && rec.status === 'in_progress' && rec.token === token) { rec.stage = 'persisted'; return true; }
      return false;
    },
    async pause(jobId, token, result) {
      const rec = map.get(jobId);
      if (rec && rec.token === token) { map.set(jobId, { fingerprint: rec.fingerprint, status: 'paused', result }); return true; }
      return false;
    },
    async fail(jobId, token, result) {
      const rec = map.get(jobId);
      if (rec && rec.token === token) { map.set(jobId, { fingerprint: rec.fingerprint, status: 'failed', result }); return true; }
      return false;
    },
    async complete(jobId, token, result) {
      const rec = map.get(jobId);
      if (rec && rec.token === token) { map.set(jobId, { fingerprint: rec.fingerprint, status: 'completed', result }); return true; }
      return false;
    },
    async release(jobId, token) {
      const rec = map.get(jobId);
      if (rec && rec.status === 'in_progress' && rec.token === token && rec.stage === 'claimed') { map.delete(jobId); return true; }
      return false;
    },
  };
}


