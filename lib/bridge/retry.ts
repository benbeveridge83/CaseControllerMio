// Caller/worker retry contract.
//
// The Bridge is stateless: one `run(input, signal)` attempt returns a result with
// an `error.retryable` flag and a receipt carrying cumulative cost and costStatus.
// The caller owns the retry loop and MUST honour this contract:
//
//   1. Retry ONLY `retryable` failures (transient service failures). Permanent
//      failures — validation, linkage, document/checksum, budget, unknown-model
//      pricing, and permanent OCR failures — are terminal and must not be retried.
//   2. Bound total attempts with `DEFAULT_RETRY_POLICY.maxAttempts` (1 initial +
//      (maxAttempts - 1) retries).
//   3. Back off exponentially between attempts (see `backoffDelayMs`).
//   4. Accumulate cost across attempts by summing each receipt's `estCostUsd`;
//      abort once the monetary budget is exhausted even if a single attempt stays
//      under it. An `unknown` costStatus (unpriced model or a failed request) means
//      the accumulated total is a lower bound, not a confirmed total.
//   5. Re-run with the SAME `jobId` so a restart is idempotent: the Bridge is a pure
//      function of its input and persists no partial state itself.

export interface RetryPolicy {
  /** Total attempts: 1 initial + (maxAttempts - 1) retries. */
  maxAttempts: number;
  baseBackoffMs: number;
  maxBackoffMs: number;
  multiplier: number;
}

export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  maxAttempts: 3,
  baseBackoffMs: 1000,
  maxBackoffMs: 30000,
  multiplier: 2,
};

/** Exponential backoff for a 1-based retry number (1 = first retry), capped. */
export function backoffDelayMs(policy: RetryPolicy, retryNumber: number): number {
  if (retryNumber <= 0) return 0;
  const delay = policy.baseBackoffMs * Math.pow(policy.multiplier, retryNumber - 1);
  return Math.min(delay, policy.maxBackoffMs);
}

/** Whether a failure should be retried given the number of retries already done. */
export function shouldRetry(retryable: boolean, retriesAlreadyDone: number, policy: RetryPolicy = DEFAULT_RETRY_POLICY): boolean {
  return retryable && retriesAlreadyDone < policy.maxAttempts - 1;
}