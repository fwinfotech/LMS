import {
  type CallHandler,
  ConflictException,
  type ExecutionContext,
  Inject,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import type { CachePort } from '@repo/shared-kernel';
import type { Request } from 'express';
import { type Observable, of, tap } from 'rxjs';

import { getRequestContext } from '../correlation/correlation';
import { CACHE } from '../tokens';
import { buildIdempotencyKey, IDEMPOTENCY_HEADER, MUTATING_METHODS } from './idempotency.key';

const TTL_SECONDS = 60 * 60 * 24; // 24h replay window
const LOCK_TTL_SECONDS = 30; // in-flight reservation — generous upper bound on a single handler's duration

/** Client-retry safety for non-idempotent POSTs (Art. X). Cache failures degrade to a miss (Art. VIII). */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(@Inject(CACHE) private readonly cache: CachePort) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const req = context.switchToHttp().getRequest<Request>();
    const method = req.method.toUpperCase();
    const header = req.headers[IDEMPOTENCY_HEADER];
    const clientKey = Array.isArray(header) ? header[0] : header;

    if (!MUTATING_METHODS.has(method) || !clientKey) {
      return next.handle();
    }

    const ctx = getRequestContext(req);
    const cacheKey = buildIdempotencyKey({
      key: clientKey,
      method,
      path: req.path,
      tenantId: ctx.tenantId,
      // The authenticated principal, else an IP fallback so two distinct unauthenticated callers reusing
      // the same Idempotency-Key don't collide (the principal is set by JwtAuthGuard, which runs first).
      accountId: ctx.principalId ?? `ip:${req.ip ?? 'unknown'}`,
    });

    const cached = await this.cache.get<unknown>(cacheKey).catch(() => null);
    if (cached !== null && cached !== undefined) {
      return of(cached);
    }

    // Atomically RESERVE the key before running the handler (review): a get-then-set alone lets two
    // concurrent same-key retries BOTH execute. If the reservation fails, another request is already in
    // flight → 409. Fail-OPEN on a cache error (Art. VIII): treat as reserved and proceed.
    const lockKey = `${cacheKey}:lock`;
    const reserved = await this.cache.setIfAbsent(lockKey, '1', LOCK_TTL_SECONDS).catch(() => true);
    if (!reserved) {
      throw new ConflictException('A request with this Idempotency-Key is already in progress');
    }

    return next.handle().pipe(
      tap({
        next: (body: unknown) => {
          // Cache the result for replay; leave the lock to expire — the cached result now serves retries,
          // so a concurrent retry gets the result (or, in the tiny set→expiry window, a 409), never a
          // second execution.
          void this.cache.set(cacheKey, body, TTL_SECONDS).catch(() => undefined);
        },
        error: () => {
          // The handler failed → release the lock so a genuine retry can proceed immediately.
          void this.cache.del(lockKey).catch(() => undefined);
        },
      }),
    );
  }
}
