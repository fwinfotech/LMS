import rateLimit from '@fastify/rate-limit';
import { RateLimitedError } from '@repo/novaflow-shared-kernel';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import type { ServerConfig } from './config';

export interface RateLimitDeps {
  /** Override `max` (per-caller per-window) for tests. */
  max?: number;
  /** Override the time window (ms or a humanized string) for tests. */
  timeWindow?: number | string;
}

/** Endpoints exempt from the limiter so an orchestrator probe cannot be self-throttled (FR-018). */
const ALLOW_LIST = new Set(['/v1/health', '/metrics']);

/**
 * The per-caller key (FR-014): the resolved principal (`account:workspace`) when available, else the
 * network identity. One caller can never throttle another. Anonymous floods stay bounded by IP.
 */
export function rateLimitKey(req: FastifyRequest): string {
  const p = req.principal;
  if (p) return `principal:${p.accountId}:${p.workspaceId}`;
  return `ip:${req.ip}`;
}

/**
 * Register the baseline per-caller HTTP rate limiter (FR-013–FR-019). Over-limit traffic flows
 * through the existing `RateLimitedError` / `RATE_LIMITED` envelope (never a 500) with `Retry-After`
 * and standard rate-limit headers; `/v1/health` (+ `/metrics`) are exempt. Registration is async
 * (Fastify plugin) but returns void; callers `await app.ready()` before use.
 */
export function registerRateLimit(
  app: FastifyInstance,
  config: ServerConfig,
  deps: RateLimitDeps = {},
): void {
  void app.register(rateLimit, {
    max: deps.max ?? config.rateLimitMax,
    timeWindow: deps.timeWindow ?? config.rateLimitWindow,
    keyGenerator: (req: FastifyRequest) => rateLimitKey(req),
    allowList: (req: FastifyRequest) => ALLOW_LIST.has(req.url.split('?')[0] ?? req.url),
    // Standard rate-limit headers on every response so clients can self-throttle (FR-016).
    addHeadersOnExceeding: { 'x-ratelimit-limit': true, 'x-ratelimit-remaining': true, 'x-ratelimit-reset': true },
    addHeaders: {
      'x-ratelimit-limit': true,
      'x-ratelimit-remaining': true,
      'x-ratelimit-reset': true,
      'retry-after': true,
    },
    // Map the plugin's exceed callback onto the existing domain error so the standard error handler
    // produces the `{ error: { code: 'RATE_LIMITED' }, meta }` envelope — never a 500 (FR-015). The
    // plugin THROWS this builder's return value, so we RETURN the RateLimitedError; the error handler
    // then maps it to a 429 envelope.
    errorResponseBuilder: (_req: FastifyRequest, context: { after: string; max: number }) =>
      new RateLimitedError(`Rate limit exceeded, retry after ${context.after}`, {
        max: context.max,
        retryAfter: context.after,
      }),
  });

  // Belt-and-suspenders: ensure Retry-After is present on the 429 even though the error handler runs
  // (the plugin sets it, but if a custom errorResponseBuilder throws, re-affirm on send). This is a
  // no-op for non-429 responses.
  app.addHook('onSend', async (_req: FastifyRequest, reply: FastifyReply, payload) => {
    if (reply.statusCode === 429 && !reply.getHeader('retry-after')) {
      reply.header('retry-after', '1');
    }
    return payload;
  });
}
