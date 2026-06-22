import { describe, expect, it } from 'vitest';

import { type FocusPersistInput,FocusSession } from './focus-session';

/** A controllable clock + a recording persist sink. */
function harness(startMs = 0) {
  let t = startMs;
  const persisted: FocusPersistInput[] = [];
  const session = new FocusSession({
    persist: (input) => {
      persisted.push(input);
    },
    now: () => t,
    heartbeatMs: 60_000,
    genId: (() => {
      let n = 0;
      return () => `s${(n += 1)}`;
    })(),
  });
  return { session, persisted, advance: (ms: number) => (t += ms), set: (ms: number) => (t = ms) };
}

describe('FocusSession (T011 — heartbeat cadence ≤60s + materialize-on-stop)', () => {
  it('does not heartbeat before one cadence interval has elapsed', async () => {
    const { session, persisted, advance } = harness();
    await session.start('task-1');
    advance(30_000); // 30s < 60s
    await session.heartbeat();
    expect(persisted).toHaveLength(0);
  });

  it('heartbeats once a cadence interval has elapsed (≤60s loss bound)', async () => {
    const { session, persisted, advance } = harness();
    await session.start('task-1');
    advance(60_000);
    await session.heartbeat();
    expect(persisted).toHaveLength(1);
    expect(persisted[0]).toMatchObject({ taskId: 'task-1', durationSeconds: 60, source: 'focus' });
  });

  it('materializes the remaining focused time on stop as a TimeEntry chunk', async () => {
    const { session, persisted, advance } = harness();
    await session.start('task-1');
    advance(90_000); // 1m30s
    const stopped = await session.stop();
    expect(stopped).toBe('task-1');
    expect(persisted).toHaveLength(1);
    expect(persisted[0]).toMatchObject({ durationSeconds: 90, source: 'focus' });
    expect(session.activeTaskId).toBeNull();
  });

  it('after a heartbeat, stop only persists the un-heartbeated remainder (no double count)', async () => {
    const { session, persisted, advance } = harness();
    await session.start('task-1');
    advance(60_000);
    await session.heartbeat(); // persists 0–60s
    advance(30_000);
    await session.stop(); // persists 60–90s only
    expect(persisted.map((p) => p.durationSeconds)).toEqual([60, 30]);
    // Distinct idempotency keys per chunk (exactly-once on replay).
    expect(new Set(persisted.map((p) => p.idempotencyKey)).size).toBe(2);
  });

  it('starting a new session auto-stops and persists the prior (single active per user, FR-007)', async () => {
    const { session, persisted, advance } = harness();
    await session.start('task-A');
    advance(45_000);
    await session.start('task-B'); // should stop + persist A
    expect(persisted).toHaveLength(1);
    expect(persisted[0]).toMatchObject({ taskId: 'task-A', durationSeconds: 45 });
    expect(session.activeTaskId).toBe('task-B');
  });

  it('restarting the SAME active task is a no-op (no spurious persist)', async () => {
    const { session, persisted, advance } = harness();
    await session.start('task-A');
    advance(10_000);
    await session.start('task-A');
    expect(persisted).toHaveLength(0);
    expect(session.activeTaskId).toBe('task-A');
  });

  it('a zero-length session persists nothing on stop', async () => {
    const { session, persisted } = harness();
    await session.start('task-A');
    expect(await session.stop()).toBe('task-A');
    expect(persisted).toHaveLength(0);
  });
});
