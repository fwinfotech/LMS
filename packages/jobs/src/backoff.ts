/** Retry/backoff policy (Art. VII). Pure + deterministic given an attempt + jitter seed. */
export interface BackoffPolicy {
  readonly maxAttempts: number;
  readonly baseDelayMs: number;
  readonly maxDelayMs: number;
}

export const DEFAULT_BACKOFF: BackoffPolicy = {
  maxAttempts: 5,
  baseDelayMs: 1_000,
  maxDelayMs: 60_000,
};

/** Exponential backoff with optional deterministic jitter in [0,1]. Returns the delay before attempt N (1-based). */
export const backoffDelayMs = (
  attempt: number,
  policy: BackoffPolicy = DEFAULT_BACKOFF,
  jitter = 0,
): number => {
  const exp = policy.baseDelayMs * 2 ** Math.max(0, attempt - 1);
  const capped = Math.min(policy.maxDelayMs, exp);
  const jit = Math.max(0, Math.min(1, jitter));
  return Math.round(capped * (1 + jit));
};

/** Whether a job that has used `attempts` should be retried or routed to the DLQ. */
export const shouldRetry = (attempts: number, policy: BackoffPolicy = DEFAULT_BACKOFF): boolean =>
  attempts < policy.maxAttempts;
