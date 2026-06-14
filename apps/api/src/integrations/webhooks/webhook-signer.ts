import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
} from 'node:crypto';
import { stableStringify } from '@repo/shared';

/**
 * T033 — the PURE canonical-bytes signer + backoff (feature 019, US2,
 * SC-005/SC-007). No I/O, no secrets logged — extracted for the unit test (T028).
 *
 * The receiver recomputes the HMAC over the SAME canonical bytes from the
 * subscription's signing secret; mutating any byte of the payload changes the
 * canonical string → a different signature (tamper detection). `backoff` is
 * exponential (base * 2^(attempt-1)) with bounded jitter, monotonically
 * increasing with attempt.
 */

/** Deterministic JSON: sorted keys recursively, no whitespace drift (reuses the 009 rule). */
export function canonicalize(payload: unknown): string {
  return stableStringify(payload);
}

/** `sha256=<hex>` HMAC-SHA256 over the canonical bytes of the payload. */
export function signWebhook(payload: unknown, secret: string): string {
  const mac = createHmac('sha256', secret)
    .update(canonicalize(payload))
    .digest('hex');
  return `sha256=${mac}`;
}

/**
 * Exponential backoff (seconds) for `attempt` (1-based). base * 2^(attempt-1)
 * plus deterministic-bounded jitter (0..base-1 derived from attempt, so the
 * function is pure + monotonic). Bounded: callers stop at maxAttempts.
 */
export function backoff(attempt: number, baseSec: number): number {
  const exp = baseSec * Math.pow(2, Math.max(0, attempt - 1));
  // Bounded jitter in [0, baseSec): a small spread to de-synchronize retries
  // without breaking monotonicity (the floor of each step strictly increases).
  const jitter = (attempt * 7) % baseSec;
  return exp + jitter;
}

/** The outbound signing headers a delivery carries. */
export function buildWebhookHeaders(p: {
  payload: unknown;
  secret: string;
  eventId: string;
  eventType: string;
  occurredAt: string;
}): Record<string, string> {
  return {
    'content-type': 'application/json',
    'X-VideoMeet-Event-Id': p.eventId,
    'X-VideoMeet-Event-Type': p.eventType,
    'X-VideoMeet-Timestamp': p.occurredAt,
    'X-VideoMeet-Signature': signWebhook(p.payload, p.secret),
  };
}

// --- Signing-secret encryption-at-rest (AES-256-GCM, the SecretCipher pattern) ---
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Generate a fresh high-entropy webhook signing secret (shown once at registration). */
export function generateSigningSecret(): string {
  return `whsec_${randomBytes(32).toString('base64url')}`;
}

/** Encrypt the signing secret at rest. Stored form: base64(iv[12] | tag[16] | ct). */
export function encryptSigningSecret(plaintext: string, key: Uint8Array): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ciphertext]).toString('base64');
}

/** Decrypt the signing secret in-process at signing time (never logged). */
export function decryptSigningSecret(encoded: string, key: Uint8Array): string {
  const raw = Buffer.from(encoded, 'base64');
  const iv = raw.subarray(0, IV_BYTES);
  const tag = raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const ciphertext = raw.subarray(IV_BYTES + TAG_BYTES);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}
