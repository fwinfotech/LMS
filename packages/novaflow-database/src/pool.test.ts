import { afterEach, describe, expect, it, vi } from 'vitest';

import { createPool } from './pool';

/**
 * Review H5 — the NovaFlow pg pool must carry an explicit, env-driven ceiling (DB_POOL_MAX), not the
 * silent pg-pool default. Constructing a Pool does not connect, so this asserts the config without a DB.
 */
describe('createPool — bounded pg pool (H5)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('defaults max to 10', async () => {
    const pool = createPool('postgresql://u@localhost:5432/db');
    expect(pool.options.max).toBe(10);
    await pool.end();
  });

  it('honors DB_POOL_MAX', async () => {
    vi.stubEnv('DB_POOL_MAX', '7');
    const pool = createPool('postgresql://u@localhost:5432/db');
    expect(pool.options.max).toBe(7);
    await pool.end();
  });

  it('still injects the novaflow search_path option alongside the ceiling', async () => {
    const pool = createPool('postgresql://u@localhost:5432/db');
    expect(pool.options.options).toContain('search_path=novaflow,public');
    await pool.end();
  });
});
