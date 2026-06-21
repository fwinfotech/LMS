import { describe, expect, it } from 'vitest';

import { FakeHolds, FakeSweepAudit, FakeSweepStore, rule } from './fakes';
import { RetentionSweeper } from './sweeper';

/**
 * RETENTION-SWEEPER invariant (057, SC-005/SC-010): held data is NEVER swept (the hold veto is checked
 * at sweep time), and a rule's scope only ever matches its own workspace's data (the store is
 * workspace-bound, so a cross-workspace match is impossible by construction).
 */
describe('SWEEPER invariant: held data is never swept; scope never crosses workspaces', () => {
  it('skips a held node even though it is in-scope + over-threshold (SC-010)', async () => {
    const store = new FakeSweepStore('ws-1');
    const holds = new FakeHolds();
    holds.hold('held-1');
    const sweeper = new RetentionSweeper(store, new FakeSweepAudit(), holds);
    const r = rule({ ageSeconds: 1000 });
    store.setCandidates(r.id, [
      { id: 'held-1', ageSeconds: 9999, alreadyTombstoned: false }, // would match, but held
      { id: 'free-1', ageSeconds: 9999, alreadyTombstoned: false }, // matches → swept
    ]);

    const res = await sweeper.sweep(r);
    expect(res.swept).toEqual(['free-1']);
    expect(res.skippedHeld).toBe(1);
    expect(store.tombstoned.has('held-1')).toBe(false); // held data survives the sweep
  });

  it('checks the hold at SWEEP time, so a hold placed after rule definition still protects data (FR-030)', async () => {
    const store = new FakeSweepStore('ws-1');
    const holds = new FakeHolds();
    const sweeper = new RetentionSweeper(store, new FakeSweepAudit(), holds);
    const r = rule({ ageSeconds: 1000 });
    store.setCandidates(r.id, [{ id: 'late-hold', ageSeconds: 9999, alreadyTombstoned: false }]);
    // Hold placed AFTER the rule existed, just before the sweep runs.
    holds.hold('late-hold');
    const res = await sweeper.sweep(r);
    expect(res.swept).toEqual([]);
    expect(res.skippedHeld).toBe(1);
  });

  it('the store is workspace-bound, so the sweep can never reach another workspace (Art. II)', async () => {
    const store = new FakeSweepStore('ws-1');
    expect(store.workspaceId).toBe('ws-1');
    // A rule for ws-1 only ever asks ws-1's store for candidates; there is no handle to ws-2.
    const sweeper = new RetentionSweeper(store, new FakeSweepAudit());
    const r = rule({ workspaceId: 'ws-1' });
    store.setCandidates(r.id, []);
    expect((await sweeper.sweep(r)).swept).toEqual([]);
  });
});
