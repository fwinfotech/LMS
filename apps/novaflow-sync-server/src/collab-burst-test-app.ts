import { PgSessionStore } from '@repo/auth';
import type { Pool } from '@repo/novaflow-database';
import { PgMembershipRepository } from '@repo/permissions/pg';
import { systemClock } from '@repo/novaflow-shared-kernel';
import Fastify, { type FastifyInstance } from 'fastify';

import { registerErrorHandler } from './errors';
import { registerIdempotency } from './idempotency';
import { PgCollabRateLimiter } from './rate-limit';
import { resolvePrincipal } from './resolve-principal';
import { registerCollaborationRoutes } from './routes-collaboration';

/**
 * Test-only helper (T055 / SC-009): a minimal Fastify app that mounts ONLY the collaboration routes
 * with a DURABLE PgCollabRateLimiter configured to a tiny budget, so an over-limit burst trips the 429
 * envelope path against a real Postgres counter. Reuses the real auth hook + error handler + idempotency
 * so the 429 flows through the same machine-readable envelope the production app uses (never a 500).
 */
export function buildBurstApp(pool: Pool): FastifyInstance {
  const app = Fastify({ logger: false });
  const sessions = new PgSessionStore(pool);
  const memberships = new PgMembershipRepository(pool);
  app.decorateRequest('principal', null);
  app.decorateRequest('idempotencyKey', null);
  app.addHook('onRequest', async (req) => {
    req.principal = await resolvePrincipal(req, { pool, sessions, memberships, devHeaders: true });
  });
  registerErrorHandler(app);
  registerIdempotency(app, pool);
  void app.register(async (instance) => {
    registerCollaborationRoutes(instance, pool, {
      rateLimiter: new PgCollabRateLimiter(pool, { max: 3, windowMs: 60_000, clock: systemClock }),
    });
  });
  return app;
}
