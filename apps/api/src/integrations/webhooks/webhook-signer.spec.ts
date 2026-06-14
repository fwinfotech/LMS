import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  backoff,
  canonicalize,
  decryptSigningSecret,
  encryptSigningSecret,
  signWebhook,
} from './webhook-signer.js';

/**
 * T028 — PURE unit tests (no HTTP/DB) for the canonical-bytes signer + backoff
 * (feature 019, SC-005/SC-007). The canonical place SC-005's tamper-detection
 * rule is pinned.
 */

describe('canonicalize + signWebhook (SC-005 tamper detection)', () => {
  it('canonicalize is stable regardless of key insertion order', () => {
    const a = canonicalize({ b: 1, a: { d: 4, c: 3 } });
    const b = canonicalize({ a: { c: 3, d: 4 }, b: 1 });
    expect(a).toBe(b);
  });

  it('signWebhook is a recomputable sha256= HMAC over the canonical bytes', () => {
    const payload = { id: 'evt_1', type: 'session.started', data: { x: '1' } };
    const secret = 'whsec_test';
    const signature = signWebhook(payload, secret);
    expect(signature.startsWith('sha256=')).toBe(true);
    // A receiver recomputing it from the same secret + canonical bytes matches.
    const expected =
      'sha256=' +
      createHmac('sha256', secret).update(canonicalize(payload)).digest('hex');
    expect(signature).toBe(expected);
  });

  it('mutating ANY byte of the payload yields a different signature', () => {
    const secret = 'whsec_test';
    const base = signWebhook({ id: 'evt_1', n: 1 }, secret);
    expect(signWebhook({ id: 'evt_1', n: 2 }, secret)).not.toBe(base);
    expect(signWebhook({ id: 'evt_2', n: 1 }, secret)).not.toBe(base);
    // A different secret also breaks it (the receiver must hold the right secret).
    expect(signWebhook({ id: 'evt_1', n: 1 }, 'whsec_other')).not.toBe(base);
  });
});

describe('backoff (SC-007 exponential + bounded)', () => {
  it('is monotonically increasing with attempt', () => {
    const base = 30;
    let prev = -1;
    for (let attempt = 1; attempt <= 6; attempt += 1) {
      const value = backoff(attempt, base);
      expect(value).toBeGreaterThan(prev);
      prev = value;
    }
  });

  it('grows exponentially (roughly base * 2^(attempt-1))', () => {
    const base = 30;
    expect(backoff(1, base)).toBeGreaterThanOrEqual(base);
    expect(backoff(2, base)).toBeGreaterThanOrEqual(base * 2);
    expect(backoff(3, base)).toBeGreaterThanOrEqual(base * 4);
  });
});

describe('signing-secret encryption-at-rest (AES-256-GCM)', () => {
  it('round-trips the secret (reproducible to sign HMACs)', () => {
    const key = new Uint8Array(32).fill(7);
    const secret = 'whsec_reproducible';
    const enc = encryptSigningSecret(secret, key);
    expect(enc).not.toContain(secret);
    expect(decryptSigningSecret(enc, key)).toBe(secret);
  });
});
