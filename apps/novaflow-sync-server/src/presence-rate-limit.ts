/**
 * Per-principal heartbeat rate limiter (052, FR-020). A single client cannot amplify load or churn
 * presence with a flood of heartbeats. Implemented as an in-process token bucket behind a small
 * interface so the counter store is PLUGGABLE — the constitution notes durable rate-limit counters
 * must move to a shared store before being trusted beyond one instance; this seam lets a durable
 * adapter drop in without touching the route.
 */
export interface HeartbeatRateLimiter {
  /** True if the heartbeat is allowed; false if the principal is currently over budget. */
  allow(key: string, now: number): boolean;
}

export interface TokenBucketOptions {
  /** Maximum tokens in the bucket (burst capacity). */
  capacity: number;
  /** Tokens refilled per second. */
  refillPerSec: number;
}

interface Bucket {
  tokens: number;
  updated: number;
}

/**
 * In-process token-bucket limiter. Each principal gets a bucket of `capacity` tokens that refills at
 * `refillPerSec`. A heartbeat consumes one token; an empty bucket rejects until it refills. Defaults
 * comfortably exceed the ~15s heartbeat cadence (a legitimate client never trips it) while bounding an
 * abusive flood.
 */
export class TokenBucketRateLimiter implements HeartbeatRateLimiter {
  private readonly buckets = new Map<string, Bucket>();
  private readonly capacity: number;
  private readonly refillPerSec: number;

  constructor(opts: TokenBucketOptions = { capacity: 5, refillPerSec: 1 }) {
    this.capacity = opts.capacity;
    this.refillPerSec = opts.refillPerSec;
  }

  allow(key: string, now: number): boolean {
    const bucket = this.buckets.get(key) ?? { tokens: this.capacity, updated: now };
    const elapsedSec = Math.max(0, (now - bucket.updated) / 1000);
    bucket.tokens = Math.min(this.capacity, bucket.tokens + elapsedSec * this.refillPerSec);
    bucket.updated = now;
    if (bucket.tokens < 1) {
      this.buckets.set(key, bucket);
      return false;
    }
    bucket.tokens -= 1;
    this.buckets.set(key, bucket);
    return true;
  }
}

/** A no-op limiter (tests that don't exercise rate limiting). */
export const allowAllRateLimiter: HeartbeatRateLimiter = { allow: () => true };
