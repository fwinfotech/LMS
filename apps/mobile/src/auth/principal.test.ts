import { describe, expect, it } from 'vitest';

import { learnerIdFromToken } from './principal';

function makeToken(claims: Record<string, unknown>): string {
  const b64url = (o: unknown): string =>
    btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b64url({ alg: 'HS256' })}.${b64url(claims)}.sig`;
}

describe('learnerIdFromToken', () => {
  it('returns the sub claim', () => {
    expect(learnerIdFromToken(makeToken({ sub: 'acc-7', tenantId: 'o' }))).toBe('acc-7');
  });

  it('returns null without a token or sub', () => {
    expect(learnerIdFromToken(null)).toBeNull();
    expect(learnerIdFromToken(makeToken({ tenantId: 'o' }))).toBeNull();
  });
});
