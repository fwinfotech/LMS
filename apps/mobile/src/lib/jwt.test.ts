import { describe, expect, it } from 'vitest';

import { decodeJwtClaims, isTokenExpired, resolveTenantId } from './jwt';

/** Builds an unsigned JWT-shaped string (header.payload.sig) for decode tests. */
function makeToken(claims: Record<string, unknown>): string {
  const b64url = (o: unknown): string =>
    btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url(claims)}.signature`;
}

describe('decodeJwtClaims', () => {
  it('decodes the access-token claims', () => {
    const token = makeToken({ sub: 'acc-1', tenantId: 'org-1', role: 'learner', exp: 100 });
    expect(decodeJwtClaims(token)).toMatchObject({
      sub: 'acc-1',
      tenantId: 'org-1',
      role: 'learner',
    });
  });

  it('returns null for a malformed token (never throws)', () => {
    expect(decodeJwtClaims('not-a-jwt')).toBeNull();
    expect(decodeJwtClaims('a.b')).toBeNull();
    expect(decodeJwtClaims('a.@@@.c')).toBeNull();
  });
});

describe('resolveTenantId', () => {
  it('reads the tenantId claim', () => {
    expect(resolveTenantId(makeToken({ tenantId: 'org-9' }))).toBe('org-9');
  });

  it('returns null when there is no token or no tenant claim', () => {
    expect(resolveTenantId(null)).toBeNull();
    expect(resolveTenantId(makeToken({ sub: 'x' }))).toBeNull();
  });
});

describe('isTokenExpired', () => {
  it('compares exp against the injected now', () => {
    const token = makeToken({ exp: 1000 });
    expect(isTokenExpired(token, 999)).toBe(false);
    expect(isTokenExpired(token, 1000)).toBe(true);
    expect(isTokenExpired(token, 1001)).toBe(true);
  });

  it('treats a token without exp as not expired', () => {
    expect(isTokenExpired(makeToken({ sub: 'x' }), 9_999_999)).toBe(false);
  });
});
