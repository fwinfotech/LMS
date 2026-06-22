import { describe, expect, it } from 'vitest';

import { CelebrationTracker, detectCompletions } from './celebrations';
import type { ViewNode } from './types';

const task = (id: string, status: string): ViewNode => ({ id, type: 'Task', properties: { status } });

describe('detectCompletions (T032 — pure open→done transition + coalescing)', () => {
  it('fires once on a genuine open→done transition', () => {
    const prior = { t1: 'in_progress' };
    const c = detectCompletions(prior, [task('t1', 'done')]);
    expect(c).toEqual({ taskIds: ['t1'], count: 1, key: 't1' });
  });

  it('does NOT fire on an idempotent re-save of an already-done task (done→done)', () => {
    expect(detectCompletions({ t1: 'done' }, [task('t1', 'done')])).toBeNull();
  });

  it('does NOT fire on a first-seen already-done task (unknown prior status)', () => {
    expect(detectCompletions({}, [task('t1', 'done')])).toBeNull();
  });

  it('coalesces a bulk completion into ONE celebration (no per-task flood)', () => {
    const prior = { t1: 'open', t2: 'in_progress', t3: 'blocked' };
    const c = detectCompletions(prior, [task('t1', 'done'), task('t2', 'done'), task('t3', 'done')]);
    expect(c).toEqual({ taskIds: ['t1', 't2', 't3'], count: 3, key: 't1,t2,t3' });
  });
});

describe('CelebrationTracker (T032 — single-fire, dismissal, reopen re-fire)', () => {
  it('seeds on first observe (no celebration on initial load of done tasks)', () => {
    const tracker = new CelebrationTracker();
    expect(tracker.observe([task('t1', 'done')])).toBeNull();
  });

  it('fires exactly once for a completion and not again on refresh', () => {
    const tracker = new CelebrationTracker();
    tracker.observe([task('t1', 'in_progress')]); // seed
    expect(tracker.observe([task('t1', 'done')])).toEqual({ taskIds: ['t1'], count: 1, key: 't1' });
    // Same set again (refresh) → already-done, no re-fire.
    expect(tracker.observe([task('t1', 'done')])).toBeNull();
  });

  it('re-fires on a genuine reopen→recomplete (not an idempotent re-save)', () => {
    const tracker = new CelebrationTracker();
    tracker.observe([task('t1', 'in_progress')]);
    expect(tracker.observe([task('t1', 'done')])).not.toBeNull();
    // Reopen.
    expect(tracker.observe([task('t1', 'in_progress')])).toBeNull();
    // Recomplete → fires again (a new genuine transition).
    expect(tracker.observe([task('t1', 'done')])).toEqual({ taskIds: ['t1'], count: 1, key: 't1' });
  });

  it('dismiss suppresses the same celebration key permanently', () => {
    const tracker = new CelebrationTracker();
    tracker.observe([task('t1', 'open'), task('t2', 'open')]);
    // Pre-dismiss the batch that is about to complete.
    tracker.dismiss('t1,t2');
    expect(tracker.observe([task('t1', 'done'), task('t2', 'done')])).toBeNull();
  });

  it('a bulk completion of N tasks yields at most one celebration', () => {
    const tracker = new CelebrationTracker();
    const ids = Array.from({ length: 20 }, (_, i) => `b${i}`);
    tracker.observe(ids.map((id) => task(id, 'in_progress')));
    const celebration = tracker.observe(ids.map((id) => task(id, 'done')));
    expect(celebration).not.toBeNull();
    expect(celebration!.count).toBe(20);
  });
});
