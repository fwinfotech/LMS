import { describe, expect, it } from 'vitest';

import { SsoError } from './errors';
import { type Jwk, validateIdToken } from './oidc';
import { jwksKey, makeTestIdp, signIdToken } from './test-idp';

const idp = makeTestIdp();
const ISS = 'https://idp.example.com';
const AUD = 'novaflow-client';
const NOW = Date.UTC(2026, 5, 20, 12, 0, 0);
const baseConfig = () => ({ issuer: ISS, audience: AUD, jwks: [jwksKey(idp) as unknown as Jwk], now: NOW });

const claims = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  iss: ISS,
  aud: AUD,
  sub: 'user-123',
  email: 'alice@example.com',
  nonce: 'n-abc',
  exp: Math.floor(NOW / 1000) + 300,
  iat: Math.floor(NOW / 1000),
  jti: 'jwt-1',
  ...over,
});

describe('OIDC ID-token validation (057, FR-002)', () => {
  it('accepts a valid, correctly-signed ID token and extracts the identity', () => {
    const token = signIdToken(idp, claims());
    const id = validateIdToken(token, { ...baseConfig(), expectedNonce: 'n-abc' });
    expect(id.subject).toBe('user-123');
    expect(id.email).toBe('alice@example.com');
    expect(id.issuer).toBe(ISS);
    expect(id.assertionId).toBe('jwt-1');
  });

  it('rejects a forged signature (signed by a different key)', () => {
    const other = makeTestIdp();
    const token = signIdToken(other, claims());
    expect(() => validateIdToken(token, baseConfig())).toThrow(SsoError);
    expect(() => validateIdToken(token, baseConfig())).toThrowError(/signature/i);
  });

  it('rejects a wrong issuer', () => {
    const token = signIdToken(idp, claims({ iss: 'https://evil.example.com' }));
    try {
      validateIdToken(token, baseConfig());
      throw new Error('should have thrown');
    } catch (e) {
      expect((e as SsoError).reason).toBe('invalid_issuer');
    }
  });

  it('rejects a wrong audience', () => {
    const token = signIdToken(idp, claims({ aud: 'someone-else' }));
    expect(() => validateIdToken(token, baseConfig())).toThrow(/audience/i);
  });

  it('rejects an expired token', () => {
    const token = signIdToken(idp, claims({ exp: Math.floor(NOW / 1000) - 1000 }));
    try {
      validateIdToken(token, baseConfig());
      throw new Error('should have thrown');
    } catch (e) {
      expect((e as SsoError).reason).toBe('expired');
    }
  });

  it('rejects a nonce mismatch (replay defence)', () => {
    const token = signIdToken(idp, claims({ nonce: 'stale' }));
    try {
      validateIdToken(token, { ...baseConfig(), expectedNonce: 'n-abc' });
      throw new Error('should have thrown');
    } catch (e) {
      expect((e as SsoError).reason).toBe('invalid_nonce');
    }
  });

  it('rejects a malformed (non-JWT) token without throwing a raw error', () => {
    expect(() => validateIdToken('not-a-jwt', baseConfig())).toThrow(SsoError);
  });
});
