import { afterEach, describe, expect, it, vi } from 'vitest';

import { resolvePoolMax } from './client';

/**
 * Review H5 — the per-process pg pool ceiling must be explicit + env-driven (DB_POOL_MAX), not left at the
 * silent pg-pool default, because the consolidated API opens three pools against one Postgres.
 */
describe('resolvePoolMax — env-driven pg pool ceiling (H5)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('defaults to 10 when DB_POOL_MAX is unset', () => {
    vi.stubEnv('DB_POOL_MAX', '');
    expect(resolvePoolMax()).toBe(10);
  });

  it('uses a valid positive DB_POOL_MAX', () => {
    vi.stubEnv('DB_POOL_MAX', '25');
    expect(resolvePoolMax()).toBe(25);
  });

  it('falls back to 10 for invalid / non-positive values', () => {
    for (const v of ['0', '-5', 'abc', '1.9']) {
      vi.stubEnv('DB_POOL_MAX', v);
      // 1.9 truncates to 1 (still positive) — only the clearly-bad ones fall back.
      expect(resolvePoolMax()).toBe(v === '1.9' ? 1 : 10);
    }
  });
});
