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

/** Inject the novaflow search_path startup option unless the caller already set one. */
function withSearchPath(cfg: PoolConfig): PoolConfig {
  return { options: NOVAFLOW_SEARCH_PATH_OPTION, ...cfg };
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
