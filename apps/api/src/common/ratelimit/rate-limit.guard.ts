import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RateLimitedError, type RateLimitPort } from '@repo/shared-kernel';
import type { Request, Response } from 'express';

import { getRequestContext } from '../correlation/correlation';
import { RATE_LIMIT } from '../tokens';
import { RATE_LIMIT_META, type RateLimitOptions } from './rate-limit.decorator';

/** Global guard; enforces `@RateLimit` where present (incl. unauthenticated routes, Art. V). */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(RATE_LIMIT) private readonly rateLimit: RateLimitPort,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const opts = this.reflector.getAllAndOverride<RateLimitOptions | undefined>(RATE_LIMIT_META, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!opts) return true;

    const req = context.switchToHttp().getRequest<Request>();
    const res = context.switchToHttp().getResponse<Response>();
    const ctx = getRequestContext(req);
    const principal = ctx.principalId ?? req.ip ?? 'anon';
    const key = `${req.method}:${req.path}:${principal}`;

    try {
      const decision = await this.rateLimit.consume(key, opts.limit, opts.windowSeconds);
      res.setHeader('X-RateLimit-Limit', String(opts.limit));
      res.setHeader('X-RateLimit-Remaining', String(decision.remaining));
      if (!decision.allowed) {
        throw new RateLimitedError('Rate limit exceeded. Please retry later.');
      }
      return true;
    } catch (e) {
      if (e instanceof RateLimitedError) throw e;
      // Redis unavailable -> fail open (availability over strictness; correctness independent of cache, Art. VIII).
      return true;
    }
  }
}
