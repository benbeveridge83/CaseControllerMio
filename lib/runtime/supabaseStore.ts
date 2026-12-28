// Transactional Supabase job store. Implements the JobStore contract against the
// `mio_runtime_jobs` table plus the `mio_runtime_claim` and `mio_runtime_mutate`
// RPCs. Claim is a single row-locked transaction; every mutation is an atomic,
// token-guarded conditional update. This is the production replacement for the
// local file-backed store.

import type { JobRecord, JobStore, ClaimResult } from './store.ts';
import type { BridgeJobResult } from '../bridge/types.ts';

// Minimal structural client interface (satisfied by @supabase/supabase-js).
export interface SupabaseRuntimeClient {
  rpc(fn: string, args: Record<string, unknown>): Promise<{ data: unknown; error: { message: string } | null }>;
  from(table: string): {
    select(cols?: string): { eq(col: string, v: unknown): { maybeSingle(): Promise<{ data: unknown; error: { message: string } | null }> } };
  };
}

export interface SupabaseStoreOptions {
  client: SupabaseRuntimeClient;
  leaseMs?: number;
}

function toJobRecord(row: any): JobRecord {
  return {
    fingerprint: String(row?.fingerprint ?? ''),
    status: row?.status ?? 'in_progress',
    stage: row?.stage ?? undefined,
    result: row?.result ?? undefined,
    token: row?.token ?? undefined,
    claimedAt: row?.claimed_at ? new Date(row.claimed_at).getTime() : undefined,
  };
}

export function makeSupabaseJobStore(opts: SupabaseStoreOptions): JobStore {
  const client = opts.client;
  const leaseMs = opts.leaseMs ?? 30000;

  async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await client.rpc(fn, args);
    if (error) throw new Error(fn + ' failed: ' + error.message);
    return data as T;
  }

  async function get(jobId: string): Promise<JobRecord | null> {
    const { data, error } = await client.from('mio_runtime_jobs').select('*').eq('job_id', jobId).maybeSingle();
    if (error) throw new Error('mio_runtime_jobs get failed: ' + error.message);
    return data ? toJobRecord(data) : null;
  }

  const asJson = (result: BridgeJobResult | undefined) => (result == null ? null : (result as unknown as Record<string, unknown>));

  return {
    claim: (jobId, fingerprint) => rpc<ClaimResult>('mio_runtime_claim', { p_job_id: jobId, p_fingerprint: fingerprint, p_lease_ms: leaseMs }),
    get,
    markDispatched: (jobId, token) => rpc<boolean>('mio_runtime_mutate', { p_job_id: jobId, p_token: token, p_op: 'dispatched' }),
    checkpoint: (jobId, token, result) => rpc<boolean>('mio_runtime_mutate', { p_job_id: jobId, p_token: token, p_op: 'checkpoint', p_result: asJson(result) }),
    markPersisted: (jobId, token) => rpc<boolean>('mio_runtime_mutate', { p_job_id: jobId, p_token: token, p_op: 'persisted' }),
    pause: (jobId, token, result) => rpc<boolean>('mio_runtime_mutate', { p_job_id: jobId, p_token: token, p_op: 'pause', p_result: asJson(result) }),
    fail: (jobId, token, result) => rpc<boolean>('mio_runtime_mutate', { p_job_id: jobId, p_token: token, p_op: 'fail', p_result: asJson(result) }),
    complete: (jobId, token, result) => rpc<boolean>('mio_runtime_mutate', { p_job_id: jobId, p_token: token, p_op: 'complete', p_result: asJson(result) }),
    release: (jobId, token) => rpc<boolean>('mio_runtime_mutate', { p_job_id: jobId, p_token: token, p_op: 'release' }),
  };
}
