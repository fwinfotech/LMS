import { type CallHandler, ConflictException, type ExecutionContext } from '@nestjs/common';
import type { CachePort } from '@repo/shared-kernel';
import { lastValueFrom, of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { IdempotencyInterceptor } from './idempotency.interceptor';

/** Fake cache: `cached` is what get() returns; `reserve` is what setIfAbsent() returns. */
class FakeCache implements CachePort {
  readonly store = new Map<string, unknown>();
  setIfAbsentCalls = 0;
  constructor(private readonly opts: { reserve?: boolean; cached?: unknown } = {}) {}
  async get<T>(): Promise<T | null> {
    return (this.opts.cached as T | undefined) ?? null;
  }
  async set<T>(key: string, value: T): Promise<void> {
    this.store.set(key, value);
  }
  async del(): Promise<void> {}
  async setIfAbsent(): Promise<boolean> {
    this.setIfAbsentCalls += 1;
    return this.opts.reserve ?? true;
  }
}

const ctxFor = (method: string): ExecutionContext => {
  const req = { method, headers: { 'idempotency-key': 'k1' }, path: '/v1/x', ip: '1.1.1.1' };
  return { switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext;
};

describe('IdempotencyInterceptor — in-flight reservation (review)', () => {
  it('reserves the key and runs the handler on a fresh mutating request', async () => {
    const cache = new FakeCache({ reserve: true });
    const result = await lastValueFrom(
      await new IdempotencyInterceptor(cache).intercept(ctxFor('POST'), {
        handle: () => of({ ok: true }),
      } as CallHandler),
    );
    expect(result).toEqual({ ok: true });
    expect(cache.setIfAbsentCalls).toBe(1);
    expect(cache.store.size).toBe(1); // result cached for replay
  });

  it('returns the cached result without running the handler', async () => {
    const cache = new FakeCache({ cached: { ok: 'cached' } });
    const handle = vi.fn(() => of({ ok: 'fresh' }));
    const result = await lastValueFrom(
      await new IdempotencyInterceptor(cache).intercept(ctxFor('POST'), { handle } as CallHandler),
    );
    expect(result).toEqual({ ok: 'cached' });
    expect(handle).not.toHaveBeenCalled();
  });

  it('rejects a concurrent same-key request with 409 when the reservation is held', async () => {
    const cache = new FakeCache({ reserve: false });
    const handle = vi.fn(() => of({ ok: true }));
    await expect(
      new IdempotencyInterceptor(cache).intercept(ctxFor('POST'), { handle } as CallHandler),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(handle).not.toHaveBeenCalled();
  });

  it('passes a non-mutating GET straight through (no reservation)', async () => {
    const cache = new FakeCache({ reserve: false }); // would 409 if it tried to reserve
    const result = await lastValueFrom(
      await new IdempotencyInterceptor(cache).intercept(ctxFor('GET'), {
        handle: () => of('through'),
      } as CallHandler),
    );
    expect(result).toBe('through');
    expect(cache.setIfAbsentCalls).toBe(0);
  });
});
