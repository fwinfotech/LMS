import { describe, expect, it } from 'vitest';

import { generateToken, TOKEN_BYTES, tokensEqual } from './token';

describe('share token (055 FR-028)', () => {
  it('generates high-entropy URL-safe tokens of the expected length', () => {
    const t = generateToken();
    // base64url of 32 bytes = ceil(32/3)*4 with no padding = 43 chars.
    expect(t).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(t.length).toBe(Math.ceil((TOKEN_BYTES * 4) / 3));
  });

  it('produces unique, unguessable tokens across many generations', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 10_000; i += 1) seen.add(generateToken());
    expect(seen.size).toBe(10_000);
  });

  it('tokensEqual is true only for an exact match', () => {
    const t = generateToken();
    expect(tokensEqual(t, t)).toBe(true);
    expect(tokensEqual(t, `${t}x`)).toBe(false);
    expect(tokensEqual(t, generateToken())).toBe(false);
  });

  it('tokensEqual returns false on a length mismatch without throwing (non-leaky)', () => {
    expect(tokensEqual('short', 'a-much-longer-token-value')).toBe(false);
    expect(tokensEqual('', 'x')).toBe(false);
  });
});
