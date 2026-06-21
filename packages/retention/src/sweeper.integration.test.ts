import { describe, expect, it } from 'vitest';

import { FakeSweepAudit, FakeSweepStore, rule } from './fakes';
import { RetentionSweeper } from './sweeper';

/**
 * 057 FR-028/FR-029, SC-009: over a mixed dataset the sweeper tombstones EXACTLY the in-scope +
 * over-threshold data, leaves out-of-scope / under-threshold data untouched, and a re-run is a no-op.
 * (Driven over the in-memory store — no DB required; the pg adapter is exercised by the sync-server
 * integration suite.)
 */
describe('RetentionSweeper over a mixed dataset (SC-009)', () => {
  it('tombstones over-threshold, skips under-threshold, and re-run is idempotent', async () => {
    const store = new FakeSweepStore('ws-1');
    const audit = new FakeSweepAudit();
    const sweeper = new RetentionSweeper(store, audit);
    const r = rule({ ageSeconds: 1000 });
    store.setCandidates(r.id, [
      { id: 'old-1', ageSeconds: 5000, alreadyTombstoned: false }, // swept
      { id: 'old-2', ageSeconds: 2000, alreadyTombstoned: false }, // swept
      { id: 'young-1', ageSeconds: 500, alreadyTombstoned: false }, // under threshold → kept
      { id: 'gone', ageSeconds: 9999, alreadyTombstoned: true }, // already tombstoned → skipped
    ]);

    const res = await sweeper.sweep(r);
    expect(res.swept.sort()).toEqual(['old-1', 'old-2']);
    expect(res.skippedUnderThreshold).toBe(1);
    expect(store.tombstoned).toEqual(new Set(['old-1', 'old-2']));

    // Re-run: every match is now already tombstoned ⇒ 0 additional effect (idempotent).
    const again = await sweeper.sweep(r);
    expect(again.swept).toEqual([]);
    expect(store.tombstoned).toEqual(new Set(['old-1', 'old-2']));
  });

  it('a disabled rule sweeps nothing', async () => {
    const store = new FakeSweepStore('ws-1');
    const sweeper = new RetentionSweeper(store, new FakeSweepAudit());
    const r = rule({ status: 'disabled' });
    store.setCandidates(r.id, [{ id: 'old-1', ageSeconds: 5000, alreadyTombstoned: false }]);
    expect((await sweeper.sweep(r)).swept).toEqual([]);
  });

  it('audits each run (rule id + affected count, FR-031)', async () => {
    const store = new FakeSweepStore('ws-1');
    const audit = new FakeSweepAudit();
    const sweeper = new RetentionSweeper(store, audit);
    const r = rule();
    store.setCandidates(r.id, [{ id: 'old-1', ageSeconds: 5000, alreadyTombstoned: false }]);
    await sweeper.sweep(r);
    expect(audit.events[0]!.action).toBe('retention.sweep');
    expect(audit.events[0]!.payload!['swept']).toBe(1);
  });
});
