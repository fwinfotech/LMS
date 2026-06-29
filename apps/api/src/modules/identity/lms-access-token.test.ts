import jwt from 'jsonwebtoken';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { verifyLmsAccessToken } from './lms-access-token';

const SECRET = 'a-strong-test-secret-at-least-32-characters';

/**
 * verifyLmsAccessToken is the cross-product trust spine. It pins `algorithms: ['HS256']` so a token
 * presenting any other algorithm — notably the unsigned `none` — is rejected even if key handling ever
 * regressed (defense-in-depth).
 */
describe('verifyLmsAccessToken — algorithm pinning', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('accepts a valid HS256 token', () => {
    vi.stubEnv('JWT_ACCESS_SECRET', SECRET);
    const token = jwt.sign({ sub: 'acc', tenantId: 't1' }, SECRET, { algorithm: 'HS256' });
    expect(verifyLmsAccessToken(token)).toEqual({ accountId: 'acc', tenantId: 't1' });
  });

  it('rejects an unsigned alg=none token', () => {
    vi.stubEnv('JWT_ACCESS_SECRET', SECRET);
    const forged = jwt.sign({ sub: 'acc', tenantId: 't1' }, '', { algorithm: 'none' });
    expect(verifyLmsAccessToken(forged)).toBeNull();
  });

  it('rejects a token signed with a different secret', () => {
    vi.stubEnv('JWT_ACCESS_SECRET', SECRET);
    const wrong = jwt.sign({ sub: 'acc', tenantId: 't1' }, 'different-secret', {
      algorithm: 'HS256',
    });
    expect(verifyLmsAccessToken(wrong)).toBeNull();
  });
});
