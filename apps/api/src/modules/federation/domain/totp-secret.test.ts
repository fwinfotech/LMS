import { createHmac } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { base32Decode, TotpSecret } from './totp-secret';

// A fixed base32 secret. Compute the expected code independently to cross-check the implementation.
const SECRET = 'JBSWY3DPEHPK3PXP'; // "Hello!" base32, a common RFC test vector seed

const expectedCode = (secret: string, now: Date, step = 30, digits = 6): string => {
  const counter = Math.floor(now.getTime() / 1000 / step);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac('sha1', base32Decode(secret)).update(buf).digest();
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const binary =
    ((hmac[offset]! & 0x7f) << 24) |
    (hmac[offset + 1]! << 16) |
    (hmac[offset + 2]! << 8) |
    hmac[offset + 3]!;
  return (binary % 10 ** digits).toString().padStart(digits, '0');
};

describe('TotpSecret (040 FR-009 — pure, injected clock)', () => {
  const now = new Date('2026-06-20T12:00:00.000Z');
  const totp = TotpSecret.fromBase32(SECRET);

  it('accepts the current-step code', () => {
    expect(totp.verify(expectedCode(SECRET, now), now)).toBe(true);
  });

  it('accepts a code from the previous and next step within ±1 skew', () => {
    const prev = new Date(now.getTime() - 30_000);
    const next = new Date(now.getTime() + 30_000);
    expect(totp.verify(expectedCode(SECRET, prev), now)).toBe(true);
    expect(totp.verify(expectedCode(SECRET, next), now)).toBe(true);
  });

  it('rejects a code two steps away (outside the window)', () => {
    const farPast = new Date(now.getTime() - 90_000);
    expect(totp.verify(expectedCode(SECRET, farPast), now)).toBe(false);
  });

  it('rejects a wrong / malformed code', () => {
    expect(totp.verify('000000', now)).toBe(false);
    expect(totp.verify('abc', now)).toBe(false);
    expect(totp.verify('12345', now)).toBe(false); // wrong length
  });

  it('skew=0 rejects the adjacent step', () => {
    const prev = new Date(now.getTime() - 30_000);
    expect(totp.verify(expectedCode(SECRET, prev), now, 0)).toBe(false);
  });
});
