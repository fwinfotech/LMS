import type { Pool } from '@novaflow/database';
import { envelope } from '@novaflow/shared-kernel';
import Fastify, { type FastifyInstance } from 'fastify';

import { type CorsConfig, registerCors } from './cors';
import { registerErrorHandler } from './errors';
import { registerIdempotency } from './idempotency';
import { registerRoutes } from './routes';

export interface AppDeps {
  pool?: Pool;
  /** CORS origins (or true to reflect). Defaults to CORS_ORIGINS env, else reflect any origin. */
  cors?: CorsConfig;
}

/**
 * Builds the Fastify app: request context (principal), error→envelope mapping, idempotency,
 * and `/v1/health`. Routes for graph/CRDT/NovaQL are registered by 007 onto this instance.
 */
export function buildApp(deps: AppDeps = {}): FastifyInstance {
  const app = Fastify({ logger: false });

  // CORS first so preflight + headers wrap every route (browser clients call cross-origin).
  registerCors(app, deps.cors ?? {});

  app.decorateRequest('principal', null);
  app.decorateRequest('idempotencyKey', null);

  // Dev/test auth: principal from headers. Replaced by WebAuthn/SSO later (PRD §11).
  app.addHook('onRequest', async (req) => {
    const account = req.headers['x-account-id'];
    const workspace = req.headers['x-workspace-id'];
    const role = req.headers['x-role'];
    req.principal =
      account && workspace
        ? {
            accountId: String(account),
            workspaceId: String(workspace),
            role: role ? String(role) : 'member',
          }
        : null;
  });

  registerErrorHandler(app);
  if (deps.pool) {
    registerIdempotency(app, deps.pool);
    registerRoutes(app, deps.pool);
  }

  app.get('/v1/health', async () => envelope({ status: 'ok' }));

  return app;
}
