import { describe, expect, it } from 'vitest';

import { backoffSeconds, safeEqualHex, signPayload, verifyInbound } from './signature';

const secret = 'shh';
const body = '{"a":1}';
const ts = 1_700_000_000;

describe('webhook signature', () => {
  it('signPayload is deterministic and binds timestamp+body', () => {
    expect(signPayload(secret, ts, body)).toBe(signPayload(secret, ts, body));
    expect(signPayload(secret, ts, body)).not.toBe(signPayload(secret, ts + 1, body));
    expect(signPayload(secret, ts, body)).not.toBe(signPayload(secret, ts, body + ' '));
  });

  it('verifyInbound accepts a fresh, correctly-signed request', () => {
    const sig = signPayload(secret, ts, body);
    expect(verifyInbound({ secret, timestamp: ts, body, signature: sig, nowSec: ts + 10 })).toEqual(
      { ok: true },
    );
  });

  it('REPLAY: rejects a timestamp outside the tolerance window before checking the signature', () => {
    const sig = signPayload(secret, ts, body);
    expect(
      verifyInbound({ secret, timestamp: ts, body, signature: sig, nowSec: ts + 10_000 }),
    ).toEqual({
      ok: false,
      reason: 'stale',
    });
  });

  it('FORGERY: rejects a wrong signature', () => {
    expect(
      verifyInbound({ secret, timestamp: ts, body, signature: 'deadbeef', nowSec: ts }),
    ).toEqual({
      ok: false,
      reason: 'bad_signature',
    });
    expect(
      verifyInbound({
        secret: 'other',
        timestamp: ts,
        body,
        signature: signPayload(secret, ts, body),
        nowSec: ts,
      }),
    ).toEqual({ ok: false, reason: 'bad_signature' });
  });

  it('safeEqualHex is false on mismatch/format errors, never throws', () => {
    expect(safeEqualHex('aa', 'aa')).toBe(true);
    expect(safeEqualHex('aa', 'bb')).toBe(false);
    expect(safeEqualHex('aa', 'a')).toBe(false); // length mismatch
    expect(() => safeEqualHex('xyz', 'ab')).not.toThrow(); // non-hex input never throws
  });

  it('backoffSeconds escalates and caps', () => {
    expect(backoffSeconds(1)).toBe(300);
    expect(backoffSeconds(99)).toBe(21600);
  });
});
