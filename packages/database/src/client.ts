import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from './generated/client';

export type DbMode = 'primary' | 'replica';

/**
 * Per-process connection-pool ceiling for the pg driver adapter, from `DB_POOL_MAX` (default 10 — the
 * pg-pool default). The consolidated API opens THREE pools (this LMS client, the conferencing client, and
 * the NovaFlow pg pool); with N replicas plus the worker fleet they multiply against one Postgres, so the
 * ceiling must be set explicitly and tuned from one validated env var rather than left at the silent
 * default (review H5). Sized as `max_connections / replicas / pools`.
 */
export const resolvePoolMax = (): number => {
  const n = Math.trunc(Number(process.env['DB_POOL_MAX']));
  return Number.isFinite(n) && n > 0 ? n : 10;
};

let primaryClient: PrismaClient | undefined;
let replicaClient: PrismaClient | undefined;

const create = (connectionString: string): PrismaClient =>
  new PrismaClient({ adapter: new PrismaPg({ connectionString, max: resolvePoolMax() }) });

/**
 * Returns a pooled PrismaClient. `replica` routes heavy reporting to DATABASE_REPLICA_URL when set,
 * else falls back to primary (read-your-writes stay on primary). Art. IX.
 */
export const getClient = (mode: DbMode = 'primary'): PrismaClient => {
  if (mode === 'replica') {
    const url = process.env.DATABASE_REPLICA_URL;
    if (url !== undefined && url !== '') {
      replicaClient ??= create(url);
      return replicaClient;
    }
  }
  primaryClient ??= create(process.env.DATABASE_URL ?? '');
  return primaryClient;
};

/** Cheap readiness probe (consumed by apps/api /readiness, Art. XIII). */
export const ping = async (client: PrismaClient = getClient()): Promise<boolean> => {
  try {
    await client.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
};

export const disconnectAll = async (): Promise<void> => {
  await Promise.all([primaryClient?.$disconnect(), replicaClient?.$disconnect()]);
  primaryClient = undefined;
  replicaClient = undefined;
};

export interface CreatePrismaClientOptions {
  /** Postgres connection string. Falls back to DATABASE_URL when omitted. */
  connectionString?: string | undefined;
  /** Pool ceiling. Defaults to {@link resolvePoolMax} (`DB_POOL_MAX`, else 10). */
  max?: number | undefined;
}

/**
 * Creates a standalone PrismaClient wired to the `pg` driver adapter.
 *
 * Ported from the former @repo/conferencing-db on consolidation M2 so the
 * conferencing-api DatabaseModule keeps a single-instance, explicitly-configured
 * client. Prisma 7 is Rust-engine-free and REQUIRES a driver adapter; this is the
 * one place that constructs it. Prefer {@link getClient} for the pooled singletons.
 */
export const createPrismaClient = (options: CreatePrismaClientOptions = {}): PrismaClient => {
  const connectionString = options.connectionString ?? process.env['DATABASE_URL'];
  if (connectionString === undefined || connectionString === '') {
    throw new Error('@repo/database: DATABASE_URL is not set and no connectionString was provided');
  }
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString, max: options.max ?? resolvePoolMax() }),
  });
};
