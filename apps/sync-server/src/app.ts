import { PgSessionStore } from '@novaflow/auth';
import type { Pool } from '@novaflow/database';
import { PgMembershipRepository } from '@novaflow/permissions/pg';
import { envelope } from '@novaflow/shared-kernel';
import Fastify, { type FastifyInstance } from 'fastify';

import { type CorsConfig, registerCors } from './cors';
import { registerErrorHandler } from './errors';
import { registerIdempotency } from './idempotency';
import { devHeadersEnabled, resolvePrincipal } from './resolve-principal';
import { registerRoutes } from './routes';

export interface AppDeps {
  pool?: Pool;
  /** CORS origins (or true to reflect). Defaults to CORS_ORIGINS env, else reflect any origin. */
  cors?: CorsConfig;
  /**
   * Whether the legacy `x-*` dev headers resolve a principal. Defaults to {@link devHeadersEnabled}
   * (on outside production / when AUTH_DEV_HEADERS=1). Tests set `false` to prove that headers alone
   * resolve no principal (INV-HEADER-NO-PRINCIPAL).
   */
  devHeaders?: boolean;
}

/**
 * Builds the Fastify app: the principal-resolution seam (041) replacing the old header hook,
 * error→envelope mapping, idempotency, and `/v1/health`. Routes are registered when a pool is given.
 */
export function buildApp(deps: AppDeps = {}): FastifyInstance {
  const app = Fastify({ logger: false });

  // CORS first so preflight + headers wrap every route (browser clients call cross-origin).
  registerCors(app, deps.cors ?? {});

  app.decorateRequest('principal', null);
  app.decorateRequest('idempotencyKey', null);

  // Real auth at the boundary (041, Art. III): a request resolves a principal from a verified
  // session or API key via the single resolvePrincipal seam. The dev-header path is gated.
  if (deps.pool) {
    const pool = deps.pool;
    const sessions = new PgSessionStore(pool);
    const memberships = new PgMembershipRepository(pool);
    const useDevHeaders = deps.devHeaders ?? devHeadersEnabled();
    app.addHook('onRequest', async (req) => {
      req.principal = await resolvePrincipal(req, {
        pool,
        sessions,
        memberships,
        devHeaders: useDevHeaders,
      });
    });
  } else {
    // No pool (health-only test app): nothing to authenticate against.
    app.addHook('onRequest', async (req) => {
      req.principal = null;
    });
  }

  registerErrorHandler(app);
  if (deps.pool) {
    registerIdempotency(app, deps.pool);
    registerRoutes(app, deps.pool);
  }

  app.get('/v1/health', async () => envelope({ status: 'ok' }));

  return app;
}
