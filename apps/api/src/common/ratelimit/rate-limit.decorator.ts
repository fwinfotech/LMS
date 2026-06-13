import { SetMetadata } from '@nestjs/common';

export const RATE_LIMIT_META = 'lumen:rate-limit';

export interface RateLimitOptions {
  readonly limit: number;
  readonly windowSeconds: number;
}

/** Opt-in per-route limit (Art. V/X), e.g. `@RateLimit(5, 60)` — 5 requests / 60s. */
export const RateLimit = (limit: number, windowSeconds: number): MethodDecorator & ClassDecorator =>
  SetMetadata(RATE_LIMIT_META, { limit, windowSeconds } satisfies RateLimitOptions);
