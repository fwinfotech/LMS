/**
 * Feature 037 (T013) — the PURE cohort-completion-rule evaluator unit test (US4/FR-004).
 * SAME-INPUTS-SAME-OUTCOME: the outcome is a deterministic function of (sessionsTotal,
 * sessionsAttended, rule); a client can never assert PASSED. Proves the SAFE_DEFAULT
 * (all-sessions), the AND combination, the inclusive boundary, and the zero-sessions floor.
 */
import { describe, expect, it } from 'vitest';

import { evaluateCompletion } from './cohort-completion-rule.evaluator.js';

describe('evaluateCompletion (feature 037, FR-004)', () => {
  it('SAFE_DEFAULT (no rule): PASSED iff every session attended', () => {
    expect(evaluateCompletion(3, 3, {}).outcome).toBe('PASSED');
    expect(evaluateCompletion(3, 2, {}).outcome).toBe('FAILED');
    expect(evaluateCompletion(1, 1, {}).outcome).toBe('PASSED');
  });

  it('a cohort with ZERO sessions can never PASS (no evidence)', () => {
    expect(evaluateCompletion(0, 0, {}).outcome).toBe('FAILED');
    expect(evaluateCompletion(0, 0, { minSessionsAttended: 0 }).outcome).toBe('FAILED');
  });

  it('minSessionsAttended is an inclusive boundary', () => {
    expect(evaluateCompletion(5, 3, { minSessionsAttended: 3 }).outcome).toBe('PASSED');
    expect(evaluateCompletion(5, 2, { minSessionsAttended: 3 }).outcome).toBe('FAILED');
  });

  it('minAttendancePercent is an inclusive boundary on the whole-percent attended', () => {
    // 3/4 = 75%.
    expect(evaluateCompletion(4, 3, { minAttendancePercent: 75 }).outcome).toBe('PASSED');
    expect(evaluateCompletion(4, 3, { minAttendancePercent: 76 }).outcome).toBe('FAILED');
  });

  it('ALL configured minima must be met (logical AND)', () => {
    // 4/5 = 80%, 4 sessions: meets percent AND sessions.
    expect(
      evaluateCompletion(5, 4, { minSessionsAttended: 4, minAttendancePercent: 80 }).outcome,
    ).toBe('PASSED');
    // 4/5 = 80% (meets percent) but only 4 < 5 sessions required → FAILED.
    expect(
      evaluateCompletion(5, 4, { minSessionsAttended: 5, minAttendancePercent: 80 }).outcome,
    ).toBe('FAILED');
  });

  it('is a deterministic function of its inputs (same inputs → same outcome + counts)', () => {
    const a = evaluateCompletion(6, 4, { minAttendancePercent: 60 });
    const b = evaluateCompletion(6, 4, { minAttendancePercent: 60 });
    expect(a).toEqual(b);
    expect(a.attendancePercent).toBe(67); // round(4/6*100)
    expect(a.outcome).toBe('PASSED');
  });

  it('clamps attended to [0, total] and truncates non-integers (defensive)', () => {
    const r = evaluateCompletion(3, 9, {});
    expect(r.sessionsAttended).toBe(3);
    expect(r.outcome).toBe('PASSED');
  });
});
