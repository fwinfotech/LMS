import { describe, expect, it } from 'vitest';

import { buildIdempotencyKey, MUTATING_METHODS } from './idempotency.key';

describe('idempotency key', () => {
  it('scopes by tenant, method, path and client key', () => {
    expect(
      buildIdempotencyKey({ key: 'abc', method: 'post', path: '/v1/enrollments', tenantId: 't1' }),
    ).toBe('idem:t1:POST:/v1/enrollments:abc');
  });

  it('falls back to global scope without a tenant', () => {
    expect(buildIdempotencyKey({ key: 'k', method: 'POST', path: '/v1/x' })).toBe(
      'idem:global:POST:/v1/x:k',
    );
  });

  it('treats only unsafe verbs as mutating', () => {
    expect(MUTATING_METHODS.has('POST')).toBe(true);
    expect(MUTATING_METHODS.has('GET')).toBe(false);
  });
});
