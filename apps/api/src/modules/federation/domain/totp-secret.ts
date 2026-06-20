import { createHmac } from 'node:crypto';

/**
 * RFC 6238 TOTP verification as a PURE value object (040 FR-009). The seed is a base32 secret; `verify`
 * accepts a 6-digit code within ±`skew` 30s steps of the injected `now` (default ±1, ~90s tolerance for
 * clock drift). No wall-clock is read — the caller injects `now` so the rule is deterministic under test.
 * Generation lives in the infrastructure adapter; only the verification rule (the security-critical part)
 * is here so it is unit-tested in isolation.
 */
export class TotpSecret {
  private constructor(
    private readonly key: Buffer,
    private readonly stepSeconds: number,
    private readonly digits: number,
  ) {}

  static fromBase32(secret: string, stepSeconds = 30, digits = 6): TotpSecret {
    return new TotpSecret(base32Decode(secret), stepSeconds, digits);
  }

  /** True iff `code` matches the expected TOTP at `now` within ±`skew` steps (constant set of candidates). */
  verify(code: string, now: Date, skew = 1): boolean {
    const cleaned = code.replace(/\s+/g, '');
    if (!/^\d+$/.test(cleaned) || cleaned.length !== this.digits) return false;
    const counter = Math.floor(now.getTime() / 1000 / this.stepSeconds);
    for (let offset = -skew; offset <= skew; offset += 1) {
      if (this.codeAt(counter + offset) === cleaned) return true;
    }
    return false;
  }

  private codeAt(counter: number): string {
    const buf = Buffer.alloc(8);
    // 53-bit safe: counters at 30s steps stay well within Number range for any realistic date.
    buf.writeBigUInt64BE(BigInt(counter));
    const hmac = createHmac('sha1', this.key).update(buf).digest();
    const lastByte = hmac[hmac.length - 1];
    if (lastByte === undefined) return '';
    const offset = lastByte & 0x0f;
    const b0 = hmac[offset] ?? 0;
    const b1 = hmac[offset + 1] ?? 0;
    const b2 = hmac[offset + 2] ?? 0;
    const b3 = hmac[offset + 3] ?? 0;
    const binary = ((b0 & 0x7f) << 24) | (b1 << 16) | (b2 << 8) | b3;
    const otp = binary % 10 ** this.digits;
    return otp.toString().padStart(this.digits, '0');
  }
}

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** Decode an RFC 4648 base32 secret (case-insensitive, padding-tolerant) to bytes. */
export const base32Decode = (input: string): Buffer => {
  const clean = input.toUpperCase().replace(/=+$/, '').replace(/\s+/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue; // skip any stray character defensively
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >>> bits) & 0xff);
    }
  }
  return Buffer.from(out);
};
