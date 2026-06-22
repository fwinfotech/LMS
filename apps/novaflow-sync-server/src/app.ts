import { PgSessionStore } from '@repo/auth';
import type { Pool } from '@repo/novaflow-database';
import { PgMembershipRepository } from '@repo/permissions/pg';
import { envelope } from '@repo/novaflow-shared-kernel';
import type { StoragePort } from '@repo/storage';
import Fastify, { type FastifyInstance } from 'fastify';

import { loadConfig, type ServerConfig } from './config';
import { type CorsConfig, registerCors } from './cors';
import { registerErrorHandler } from './errors';
import { registerIdempotency } from './idempotency';
import { buildLoggerOptions, genReqId } from './observability/logging';
import { type Metrics } from './observability/metrics';
import { type ObservabilityDeps, registerObservability } from './observability/register';
import { type RateLimitDeps,registerRateLimit } from './ratelimit';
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
  /** Validated config override (defaults to {@link loadConfig}). */
  config?: ServerConfig;
  /** Observability overrides (injectable metrics / log sink) for tests. */
  observability?: ObservabilityDeps;
  /** Rate-limit overrides (test sink / disable) for tests. */
  rateLimit?: RateLimitDeps;
  /** When false, the rate limiter is not registered (default true). */
  enableRateLimit?: boolean;
  /**
   * 058: inject the object-storage port (tests pass a MemoryStorageAdapter to drive presign→finalize
   * without an external store). Defaults inside `registerRoutes` to S3 in prod / memory otherwise.
   */
  storage?: StoragePort;
  /** 058: when true (default outside tests) start the pending-attachment reaper interval. */
  enableReaper?: boolean;
  /** 051: when true (default outside tests) start the notification delivery worker interval. */
  enableNotificationWorker?: boolean;
  /** 051: inject a notifications email adapter (tests pass the capturing fake). */
  notificationEmailAdapter?: import('./notifications/email-transport').EmailAdapter;
  /** 051: callback exposing the constructed notification service + worker (tests drive deterministically). */
  onNotifications?: import('./routes').RegisterRoutesOptions['onNotifications'];
  /** 051: inject the clock used by the notification service + worker (tests advance it deterministically). */
  notificationClock?: import('@repo/novaflow-shared-kernel').Clock;
  /**
   * Test seam: register extra routes synchronously here (same load position as the real routes, i.e.
   * after the limiter is registered) so they are subject to the same limiter/observability hooks.
   */
  extend?: (app: FastifyInstance) => void;
}

export interface BuiltApp {
  app: FastifyInstance;
  metrics: Metrics;
  config: ServerConfig;
}

/**
 * Builds the Fastify app with structured logging (043), the principal-resolution seam (041), the
 * error→envelope mapping, observability hooks + `/metrics`, the baseline rate limiter, idempotency,
 * and `/v1/health`. Routes are registered when a pool is given.
 */
export function buildApp(deps: AppDeps = {}): FastifyInstance {
  return buildAppFull(deps).app;
}

/** Like {@link buildApp} but also exposes the metrics surface + resolved config (for server + tests). */
export function buildAppFull(deps: AppDeps = {}): BuiltApp {
  const config = deps.config ?? loadConfig();

  // Structured JSON logging replaces the disabled logger (FR-001); genReqId mints/reuses the
  // correlation id (FR-002/FR-008).
  // `disableRequestLogging` suppresses Fastify's built-in incoming/completed lines so OUR single
  // structured completion line is the only one per request (FR-003, SC-001).
  const app = Fastify({
    logger: buildLoggerOptions(config),
    genReqId,
    disableRequestLogging: true,
    // On close, drain in-flight requests but force-close idle keep-alive sockets so a graceful
    // shutdown completes within the bounded window instead of waiting on an idle connection (SC-008).
    forceCloseConnections: 'idle',
  });

  // CORS first so preflight + headers wrap every route (browser clients call cross-origin).
  registerCors(app, deps.cors ?? {});

  app.decorateRequest('principal', null);
  app.decorateRequest('idempotencyKey', null);
  app.decorateRequest('errorCode', undefined);
  app.decorateRequest('startTime', undefined);

  // Observability lifecycle (log line + metrics, error-swallowed) + GET /metrics (FR-001/FR-009).
  const metrics = registerObservability(app, config, deps.observability ?? {});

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

  // Rate limiter AFTER the principal hook so the key can use the resolved principal (FR-014, T020).
  if (deps.enableRateLimit ?? true) {
    registerRateLimit(app, config, deps.rateLimit ?? {});
  }

  registerErrorHandler(app);

  // Idempotency hooks live on the ROOT so they apply to every route (including routes a test adds
  // directly on the returned instance), matching the pre-043 behaviour.
  if (deps.pool) {
    registerIdempotency(app, deps.pool);
  }

  // Routes load in a child context registered AFTER the rate-limit plugin so the plugin's global
  // onRequest hook is in place before each route is built (a `void app.register(plugin)` followed by
  // a sibling `app.get` does NOT pick up the deferred hook — the route must load after the plugin).
  void app.register(async (instance) => {
    if (deps.pool) {
      registerRoutes(instance, deps.pool, {
        ...(deps.storage ? { storage: deps.storage } : {}),
        // The reaper runs outside tests by default; tests leave it off for determinism.
        enableReaper: deps.enableReaper ?? process.env.NODE_ENV !== 'test',
        // 051: the delivery worker interval runs outside tests by default; tests drive runOnce() by hand.
        enableNotificationWorker: deps.enableNotificationWorker ?? process.env.NODE_ENV !== 'test',
        // 057: the retention sweeper background job runs outside tests by default; tests drive it by hand.
        enableRetentionJob: process.env.NODE_ENV !== 'test',
        ...(deps.notificationEmailAdapter ? { notificationEmailAdapter: deps.notificationEmailAdapter } : {}),
        ...(deps.onNotifications ? { onNotifications: deps.onNotifications } : {}),
        ...(deps.notificationClock ? { notificationClock: deps.notificationClock } : {}),
        // 060: thread the resolved config so monetization reads the same validated boundary.
        config,
      });
    }
    deps.extend?.(instance);
    instance.get('/v1/health', async () => envelope({ status: 'ok' }));
  });

  return { app, metrics, config };
}
