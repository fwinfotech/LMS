import { randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Share-token generation + non-leaky compare (055 FR-028).
 *
 * Tokens are high-entropy, unguessable secrets distinct from any logged-in principal: 32 random bytes
 * (256 bits) URL-safe-base64 encoded. That far exceeds the entropy needed to defeat brute force /
 * enumeration; the durable per-source resolution-attempt throttle (share_resolve_attempts) layers on
 * top so even an online guessing flood is bounded.
 */

/** The number of random bytes backing a token (256 bits of entropy). */
export const TOKEN_BYTES = 32;

/** Generate a fresh high-entropy URL-safe token. */
export function generateToken(): string {
  return randomBytes(TOKEN_BYTES).toString('base64url');
}

/**
 * Constant-time token comparison (055 FR-028): never short-circuits on the first differing byte, so an
 * attacker cannot use timing to recover a token byte-by-byte. Length-mismatched inputs return false
 * without leaking the comparison position. Used wherever a presented token is matched against a stored
 * value in memory (the DB lookup itself is by exact equality on a unique index).
 */
export function tokensEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}
