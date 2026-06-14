import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Webhook signing & verification (028, Art. XVIII/V). The signed message binds the timestamp to the
 * body (`<timestamp>.<body>`), so a captured signature cannot be replayed against a different body, and
 * the timestamp itself is range-checked to defeat replay of the *same* request after a tolerance window.
 * HMAC-SHA256; comparison is constant-time to avoid a signature-forgery timing oracle.
 */
const signingInput = (timestamp: number, body: string): string => `${timestamp}.${body}`;

export const signPayload = (secret: string, timestamp: number, body: string): string =>
  createHmac('sha256', secret).update(signingInput(timestamp, body)).digest('hex');

/** Constant-time hex comparison; false on any length/format mismatch (never throws). */
export const safeEqualHex = (a: string, b: string): boolean => {
  if (a.length !== b.length) return false;
  try {
    return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
};

export type VerifyResult = { ok: true } | { ok: false; reason: 'stale' | 'bad_signature' };

/**
 * Verify an inbound signature with replay protection. Rejects when the timestamp is outside
 * ±toleranceSec of `now`, then constant-time-compares the recomputed HMAC. Order matters: a stale
 * request is rejected before any secret-dependent work.
 */
export const verifyInbound = (params: {
  secret: string;
  timestamp: number;
  body: string;
  signature: string;
  nowSec: number;
  toleranceSec?: number;
}): VerifyResult => {
  const tolerance = params.toleranceSec ?? 300;
  if (
    !Number.isFinite(params.timestamp) ||
    Math.abs(params.nowSec - params.timestamp) > tolerance
  ) {
    return { ok: false, reason: 'stale' };
  }
  const expected = signPayload(params.secret, params.timestamp, params.body);
  return safeEqualHex(expected, params.signature)
    ? { ok: true }
    : { ok: false, reason: 'bad_signature' };
};

/** Exponential backoff (seconds) for outbound delivery retries: 60, 300, 1800, 7200, capped. */
export const backoffSeconds = (attempts: number): number => {
  const ladder = [60, 300, 1800, 7200, 21600];
  return ladder[Math.min(attempts, ladder.length - 1)] ?? 21600;
};
