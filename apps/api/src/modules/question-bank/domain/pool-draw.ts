import { PoolShortfallError } from './errors';

/**
 * 044 pool sufficiency + version-chain helpers (pure domain).
 */

export interface PoolData {
  id: string;
  tenantId: string;
  drawCount: number;
  selectorTag: string | null;
}

/** Throw `PoolShortfallError` when the pool's eligible item count is below its draw count (FR-006, INV-3). */
export const assertSufficient = (drawCount: number, eligibleCount: number): void => {
  if (eligibleCount < drawCount) throw new PoolShortfallError(eligibleCount, drawCount);
};

/** Next monotonic version number for a bank item (INV-2). Starts at 1 when there is no prior version. */
export const nextVersionNumber = (currentVersionNumber: number | null): number =>
  (currentVersionNumber ?? 0) + 1;

/**
 * Deterministic, seedable selection of N ids — NO Math.random in code under test. The seed (clock + attempt
 * id supplied by the caller) drives a small LCG so tests are reproducible. Production draws use the Postgres
 * `ORDER BY random()` path in the repository; this pure helper backs the seeded fallback + unit tests.
 */
export const selectSeeded = (ids: readonly string[], n: number, seed: number): string[] => {
  if (n >= ids.length) return [...ids];
  const pool = [...ids];
  // Fisher–Yates driven by a Lehmer LCG (deterministic for a given seed).
  let state = (seed % 2147483647) + (seed <= 0 ? 2147483646 : 0);
  if (state <= 0) state += 2147483646;
  const next = (): number => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    const tmp = pool[i] as string;
    pool[i] = pool[j] as string;
    pool[j] = tmp;
  }
  return pool.slice(0, n);
};
