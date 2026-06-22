import type { Pool } from '@repo/novaflow-database';
import { closePool, getPool, runMigrations } from '@repo/novaflow-database';
import type { FastifyInstance } from 'fastify';

import { buildAppFull } from './app';
import { loadConfig, type ServerConfig } from './config';

export interface MigrateWithRetryOptions {
  /** Total attempts before giving up on a not-yet-ready DB. */
  attempts?: number;
  /** Base backoff in ms between attempts (linear). */
  backoffMs?: number;
  /** Sleep impl (injectable for deterministic tests). */
  sleep?: (ms: number) => Promise<void>;
  /** Log sink (injectable). */
  log?: (msg: string) => void;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Run the existing migrations on boot with bounded retry/backoff for a not-yet-ready DB (FR-023).
 * A *connection* failure (DB still starting) is retried; a *migration* error (bad SQL / half schema)
 * is re-thrown immediately so startup fails loudly rather than serving a half-migrated schema.
 */
export async function migrateWithRetry(
  pool: Pool,
  opts: MigrateWithRetryOptions = {},
): Promise<string[]> {
  const attempts = opts.attempts ?? 10;
  const backoffMs = opts.backoffMs ?? 1000;
  const sleep = opts.sleep ?? defaultSleep;
  const log = opts.log ?? ((m) => console.log(m));

  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      // Probe connectivity first; a failure here means the DB is not yet accepting connections.
      await pool.query('SELECT 1');
    } catch (err) {
      if (attempt === attempts) {
        throw new Error(
          `Database not reachable after ${attempts} attempts: ${(err as Error).message}`,
        );
      }
      log(`DB not ready (attempt ${attempt}/${attempts}); retrying in ${backoffMs * attempt}ms`);
      await sleep(backoffMs * attempt);
      continue;
    }
    // Connection succeeded — run migrations. A migration error is fatal (do NOT retry/serve).
    return runMigrations(pool);
  }
  // Unreachable (the loop either returns or throws), but satisfies the type checker.
  throw new Error('migrateWithRetry exhausted attempts');
}

export interface ShutdownHandle {
  /** Trigger a graceful shutdown (idempotent). Resolves to the intended exit code. */
  shutdown: () => Promise<number>;
}

export interface ShutdownOptions {
  onExit?: (code: number) => void;
  closePoolFn?: () => Promise<void>;
}

/**
 * Drain semantics (FR-027, SC-008), free of signal/process wiring so it is unit-testable: stop
 * accepting new connections (`app.close()` drains in-flight requests), then `closePool()` — all
 * within `shutdownTimeoutMs`, with a hard-deadline fallback so a stuck drain cannot hang forever.
 * Returns the intended exit code (0 = clean drain, 1 = timed out) without calling `process.exit`.
 */
export async function gracefulShutdown(
  app: FastifyInstance,
  config: ServerConfig,
  closePoolFn: () => Promise<void> = closePool,
): Promise<number> {
  let timer: NodeJS.Timeout | undefined;
  const hardDeadline = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), config.shutdownTimeoutMs);
    timer.unref?.(); // do not keep the event loop alive solely for the deadline
  });

  const drain = (async (): Promise<'drained'> => {
    await app.close(); // stop accepting new connections + drain in-flight (SC-008)
    await closePoolFn();
    return 'drained';
  })();

  const result = await Promise.race([drain, hardDeadline]);
  if (timer) clearTimeout(timer);
  if (result === 'timeout') {
    app.log.error('graceful shutdown timed out; forcing exit');
    return 1;
  }
  return 0;
}

/**
 * Arm SIGTERM/SIGINT to run {@link gracefulShutdown} once, then exit. Separated from the drain logic
 * so tests exercise the drain without registering (leaking) process signal handlers.
 */
export function registerGracefulShutdown(
  app: FastifyInstance,
  config: ServerConfig,
  opts: ShutdownOptions = {},
): ShutdownHandle {
  const onExit = opts.onExit ?? ((code) => process.exit(code));
  let shuttingDown = false;

  const shutdown = async (): Promise<number> => {
    if (shuttingDown) return 0;
    shuttingDown = true;
    const code = await gracefulShutdown(app, config, opts.closePoolFn);
    onExit(code);
    return code;
  };

  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      app.log.info(`received ${signal}; shutting down gracefully`);
      void shutdown();
    });
  }

  return { shutdown };
}

/** Boot: migrate-with-retry, then listen, then arm graceful shutdown. */
async function main(): Promise<void> {
  const config = loadConfig();
  const pool = getPool();

  await migrateWithRetry(pool);

  const { app } = buildAppFull({ pool, config });
  registerGracefulShutdown(app, config);

  const address = await app.listen({ port: config.port, host: '0.0.0.0' });
  app.log.info(`NovaFlow sync-server listening on ${address}`);
}

// Only auto-boot when run as the entrypoint (not when imported by tests).
if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
