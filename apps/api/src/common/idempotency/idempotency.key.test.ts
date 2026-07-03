import { describe, expect, it } from 'vitest';

import { buildIdempotencyKey, MUTATING_METHODS } from './idempotency.key';

describe('idempotency key', () => {
  it('scopes by tenant, principal, method, path and client key', () => {
    expect(
      buildIdempotencyKey({
        key: 'abc',
        method: 'post',
        path: '/v1/enrollments',
        tenantId: 't1',
        accountId: 'acc1',
      }),
    ).toBe('idem:t1:acc1:POST:/v1/enrollments:abc');
  });

  it('falls back to global tenant + anon principal when neither is set', () => {
    expect(buildIdempotencyKey({ key: 'k', method: 'POST', path: '/v1/x' })).toBe(
      'idem:global:anon:POST:/v1/x:k',
    );
  });

  it('two different principals sharing a client key do NOT collide (review fix)', () => {
    const a = buildIdempotencyKey({
      key: 's',
      method: 'POST',
      path: '/v1/x',
      tenantId: 't1',
      accountId: 'a',
    });
    const b = buildIdempotencyKey({
      key: 's',
      method: 'POST',
      path: '/v1/x',
      tenantId: 't1',
      accountId: 'b',
    });
    expect(a).not.toBe(b);
  });

  it('treats only unsafe verbs as mutating', () => {
    expect(MUTATING_METHODS.has('POST')).toBe(true);
    expect(MUTATING_METHODS.has('GET')).toBe(false);
  });
});
