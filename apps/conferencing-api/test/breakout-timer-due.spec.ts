/**
 * T057 — US6 (SC-008, FR-012/FR-013): the side-effect-free timer computations.
 * computeTimerInstants (closingWarningAt = timerEndsAt - closingWarningSec, clamped >=
 * now); computeRemainingSec (>= 0); the warn-due / return-due claim predicates (a
 * missed tick is still claimed; a re-run claims nothing); an extend rewrites timerEndsAt
 * later and re-arms the warning when the new instant is in the future. No DB.
 */
import { describe, expect, it } from 'vitest';

import {
  computeExtend,
  computeRemainingSec,
  computeTimerInstants,
  isReturnDue,
  isWarnDue,
} from '../src/breakout/breakout.resolvers.js';

const NOW = new Date('2026-06-12T10:00:00.000Z');

describe('computeTimerInstants (T057, SC-008)', () => {
  it('closingWarningAt = timerEndsAt - closingWarningSec', () => {
    const { timerEndsAt, closingWarningAt } = computeTimerInstants(300, NOW, 60);
    expect(timerEndsAt.toISOString()).toBe('2026-06-12T10:05:00.000Z');
    expect(closingWarningAt.toISOString()).toBe('2026-06-12T10:04:00.000Z');
  });

  it('clamps closingWarningAt to >= now when the warning window exceeds the duration', () => {
    const { closingWarningAt } = computeTimerInstants(30, NOW, 60);
    expect(closingWarningAt.getTime()).toBe(NOW.getTime());
  });
});

describe('computeRemainingSec (T057)', () => {
  it('returns the seconds remaining (server truth)', () => {
    const endsAt = new Date(NOW.getTime() + 120_000);
    expect(computeRemainingSec(endsAt, NOW)).toBe(120);
  });

  it('clamps to 0 once expired', () => {
    const endsAt = new Date(NOW.getTime() - 5_000);
    expect(computeRemainingSec(endsAt, NOW)).toBe(0);
  });
});

describe('claim predicates (T057)', () => {
  it('warn-due iff OPEN AND closingWarningAt <= now AND warningEmittedAt IS NULL', () => {
    const warnDue = {
      status: 'OPEN' as const,
      closingWarningAt: new Date(NOW.getTime() - 1000),
      warningEmittedAt: null,
    };
    expect(isWarnDue(warnDue, NOW)).toBe(true);
    // Already warned → not due (idempotent).
    expect(isWarnDue({ ...warnDue, warningEmittedAt: NOW }, NOW)).toBe(false);
    // Not yet at the warning instant → not due.
    expect(isWarnDue({ ...warnDue, closingWarningAt: new Date(NOW.getTime() + 1000) }, NOW)).toBe(
      false,
    );
  });

  it('return-due iff OPEN AND timerEndsAt <= now (a missed tick is still claimed)', () => {
    expect(
      isReturnDue({ status: 'OPEN', timerEndsAt: new Date(NOW.getTime() - 60_000) }, NOW),
    ).toBe(true);
    // A re-run on a CLOSED session claims nothing.
    expect(
      isReturnDue({ status: 'CLOSED', timerEndsAt: new Date(NOW.getTime() - 60_000) }, NOW),
    ).toBe(false);
    // Not yet expired → not due.
    expect(isReturnDue({ status: 'OPEN', timerEndsAt: new Date(NOW.getTime() + 1000) }, NOW)).toBe(
      false,
    );
  });
});

describe('computeExtend (T057)', () => {
  it('rewrites timerEndsAt later and re-arms the warning when the new instant is future', () => {
    const currentEndsAt = new Date(NOW.getTime() + 30_000);
    const { timerEndsAt, rearmWarning } = computeExtend(currentEndsAt, 120, NOW, 60);
    expect(timerEndsAt.toISOString()).toBe(
      new Date(currentEndsAt.getTime() + 120_000).toISOString(),
    );
    expect(rearmWarning).toBe(true);
  });
});
