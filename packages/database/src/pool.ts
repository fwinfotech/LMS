import { Pool, type PoolConfig } from 'pg';

export type { Pool, PoolClient } from 'pg';

/** Create an isolated pool (used by tests and one-off scripts). */
export function createPool(config: PoolConfig | string): Pool {
  const cfg: PoolConfig = typeof config === 'string' ? { connectionString: config } : config;
  return new Pool(cfg);
}

let primary: Pool | undefined;

/** Process-wide primary pool, lazily created from DATABASE_URL. */
export function getPool(connectionString: string | undefined = process.env.DATABASE_URL): Pool {
  if (!primary) {
    if (!connectionString) throw new Error('DATABASE_URL is not set');
    primary = new Pool({ connectionString });
  }
  return primary;
}

export async function closePool(): Promise<void> {
  if (primary) {
    await primary.end();
    primary = undefined;
  }
}
