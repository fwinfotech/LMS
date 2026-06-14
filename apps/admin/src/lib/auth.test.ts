import { describe, expect, it } from 'vitest';

import { decodeClaims } from './auth';

const makeJwt = (payload: Record<string, unknown>): string =>
  `header.${btoa(JSON.stringify(payload))}.sig`;

describe('decodeClaims (admin)', () => {
  it('extracts the admin role from a JWT payload', () => {
    expect(decodeClaims(makeJwt({ role: 'org_admin', sub: 'a', tenantId: 'o' }))).toMatchObject({
      role: 'org_admin',
    });
  });

  it('returns an empty object for a malformed token', () => {
    expect(decodeClaims('garbage')).toEqual({});
  });
});
