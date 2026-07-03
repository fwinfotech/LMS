import {
  type CallHandler,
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

    return next.handle().pipe(
      tap((body: unknown) => {
        void this.cache.set(cacheKey, body, TTL_SECONDS).catch(() => undefined);
      }),
    );
  }
}
