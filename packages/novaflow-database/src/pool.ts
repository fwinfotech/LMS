import { Pool, type PoolConfig } from 'pg';

export type { Pool, PoolClient } from 'pg';

/**
 * Consolidation (NF-M8): NovaFlow's tables live in the `novaflow` Postgres schema of the unified
 * database (Prisma owns the schema — see @repo/database). Its raw SQL is UNCHANGED — it still names
 * tables unqualified (FROM nodes, INTO edges, …) — so every pool sets `search_path` to resolve those
 * to `novaflow.*` first, falling back to `public` (Lumen/VideoMeet). Sent as a libpq startup option so
 * it is in effect before any query (no race with a post-connect SET).
 */
export const NOVAFLOW_SEARCH_PATH_OPTION = '-c search_path=novaflow,public';

/**
 * Pool ceiling from `DB_POOL_MAX` (default 10). One of the three pools the consolidated API opens against
 * one Postgres (review H5) — bound it from one env var rather than leaving it at the silent pg default.
 * Kept in sync with @repo/database `resolvePoolMax` (this package has no dependency on it).
 */
const resolvePoolMax = (): number => {
  const n = Math.trunc(Number(process.env.DB_POOL_MAX));
  return Number.isFinite(n) && n > 0 ? n : 10;
};

/** Inject the novaflow search_path startup option + the pool ceiling unless the caller already set them. */
function withSearchPath(cfg: PoolConfig): PoolConfig {
  return { options: NOVAFLOW_SEARCH_PATH_OPTION, max: resolvePoolMax(), ...cfg };
}

/** Create an isolated pool (used by tests and one-off scripts). */
export function createPool(config: PoolConfig | string): Pool {
  const cfg: PoolConfig = typeof config === 'string' ? { connectionString: config } : config;
  return new Pool(withSearchPath(cfg));
}

let primary: Pool | undefined;

/** Process-wide primary pool, lazily created from DATABASE_URL. */
export function getPool(connectionString: string | undefined = process.env.DATABASE_URL): Pool {
  if (!primary) {
    if (!connectionString) throw new Error('DATABASE_URL is not set');
    primary = new Pool(withSearchPath({ connectionString }));
  }
  return primary;
}

export async function closePool(): Promise<void> {
  if (primary) {
    await primary.end();
    primary = undefined;
  }
}
