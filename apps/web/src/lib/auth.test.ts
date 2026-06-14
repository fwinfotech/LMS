import { describe, expect, it } from 'vitest';

import { decodeClaims } from './auth';

const makeJwt = (payload: Record<string, unknown>): string => {
  const b64 = btoa(JSON.stringify(payload)); // standard base64; decodeClaims normalizes url-safe chars
  return `header.${b64}.sig`;
};

describe('decodeClaims', () => {
  it('extracts role/sub/tenantId from a JWT payload', () => {
    const token = makeJwt({ role: 'instructor', sub: 'acc1', tenantId: 'org1' });
    expect(decodeClaims(token)).toMatchObject({
      role: 'instructor',
      sub: 'acc1',
      tenantId: 'org1',
    });
  });

  it('returns an empty object for a malformed token (never throws)', () => {
    expect(decodeClaims('not-a-jwt')).toEqual({});
    expect(decodeClaims('')).toEqual({});
  });
});
