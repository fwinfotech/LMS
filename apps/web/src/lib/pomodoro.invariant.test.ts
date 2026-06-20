import { describe, expect, it } from 'vitest';

import { DEFAULT_POMODORO, elapsedFocusSeconds, initPomodoro, pomodoroReducer,type PomodoroState } from './pomodoro';

/**
 * POMODORO: the focus-timer state machine never lies — `remaining` stays within [0, phase-duration],
 * focus and break strictly alternate, a focus session is counted exactly once (on focus→break), and a
 * tick does nothing unless running. A timer that miscounts sessions or runs negative would erode trust
 * in the productivity surface.
 */
const cfg = { focusSeconds: 3, breakSeconds: 2 };
const run = (s: PomodoroState, n: number): PomodoroState => {
  let cur = s;
  for (let i = 0; i < n; i += 1) cur = pomodoroReducer(cur, { type: 'tick' });
  return cur;
};

describe('INVARIANT POMODORO', () => {
  it('starts idle in the focus phase at full duration', () => {
    const s = initPomodoro(cfg);
    expect(s).toMatchObject({ phase: 'focus', status: 'idle', remaining: 3, completedFocus: 0 });
  });

  it('ignores ticks while not running', () => {
    const s = initPomodoro(cfg);
    expect(run(s, 5).remaining).toBe(3); // idle → unchanged
  });

  it('ticks down then rolls focus→break, counting one focus session', () => {
    let s = pomodoroReducer(initPomodoro(cfg), { type: 'start' });
    s = run(s, 3); // 3s focus elapses
    expect(s.phase).toBe('break');
    expect(s.remaining).toBe(2); // break duration
    expect(s.completedFocus).toBe(1);
    expect(s.status).toBe('running'); // rolls straight into break
  });

  it('alternates phases and counts only focus completions', () => {
    let s = pomodoroReducer(initPomodoro(cfg), { type: 'start' });
    s = run(s, 3 + 2 + 3); // focus, break, focus
    expect(s.phase).toBe('break');
    expect(s.completedFocus).toBe(2); // two focus sessions, breaks don't count
  });

  it('remaining never goes negative or exceeds the phase duration', () => {
    let s = pomodoroReducer(initPomodoro(cfg), { type: 'start' });
    for (let i = 0; i < 50; i += 1) {
      s = pomodoroReducer(s, { type: 'tick' });
      const max = s.phase === 'focus' ? cfg.focusSeconds : cfg.breakSeconds;
      expect(s.remaining).toBeGreaterThanOrEqual(0);
      expect(s.remaining).toBeLessThanOrEqual(max);
    }
  });

  it('pause/resume gate ticks; reset returns to a fresh focus', () => {
    let s = pomodoroReducer(initPomodoro(cfg), { type: 'start' });
    s = pomodoroReducer(s, { type: 'tick' }); // remaining 2
    s = pomodoroReducer(s, { type: 'pause' });
    expect(run(s, 5).remaining).toBe(2); // paused → ticks ignored
    s = pomodoroReducer(s, { type: 'reset' });
    expect(s).toMatchObject({ phase: 'focus', status: 'idle', remaining: 3, completedFocus: 0 });
  });

  it('uses sane defaults (25/5 minutes)', () => {
    expect(DEFAULT_POMODORO).toEqual({ focusSeconds: 1500, breakSeconds: 300 });
  });

  // 054 T016: elapsed-focus accounting for materialize-on-stop. No behavior change to the reducer; this
  // is a pure read over its state.
  it('elapsedFocusSeconds counts only focus-phase elapsed time (focusSeconds − remaining)', () => {
    let s = pomodoroReducer(initPomodoro(cfg), { type: 'start' });
    expect(elapsedFocusSeconds(s)).toBe(0); // just started, nothing elapsed
    s = pomodoroReducer(s, { type: 'tick' }); // remaining 2 of 3
    expect(elapsedFocusSeconds(s)).toBe(1);
    s = pomodoroReducer(s, { type: 'skip' }); // → break phase
    expect(s.phase).toBe('break');
    expect(elapsedFocusSeconds(s)).toBe(0); // break time is not tracked work
  });
});
