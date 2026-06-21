import { describe, expect, it } from 'vitest';

import { resolveBookingFee } from './booking-fee.policy.js';

/**
 * Feature 034 — fee-policy invariants (FR-006). The resolver is PURE; these prove the three
 * documented outcomes: late-cancel INSIDE the window charges lateCancelFee; a no-show charges
 * noShowFee; a cancel OUTSIDE the window charges nothing. Money is minor-unit integers.
 */
describe('resolveBookingFee (feature 034 — server-authoritative fee policy)', () => {
  const slotStartsAt = new Date('2026-07-01T10:00:00.000Z');
  const base = {
    slotStartsAt,
    noShowFeeMinor: 50000, // ₹500
    lateCancelFeeMinor: 20000, // ₹200
    lateCancelWindowMinutes: 60,
  };

  it('INVARIANT no-show charges the noShowFee', () => {
    const decision = resolveBookingFee({
      ...base,
      action: 'NO_SHOW',
      now: new Date('2026-07-01T10:30:00.000Z'),
    });
    expect(decision).toEqual({ kind: 'NO_SHOW_FEE', amountMinor: 50000 });
  });

  it('INVARIANT late-cancel INSIDE the window charges the lateCancelFee', () => {
    // 30 min before the slot — inside the 60-min window.
    const decision = resolveBookingFee({
      ...base,
      action: 'CANCEL',
      now: new Date('2026-07-01T09:30:00.000Z'),
    });
    expect(decision).toEqual({ kind: 'LATE_CANCEL_FEE', amountMinor: 20000 });
  });

  it('INVARIANT cancel OUTSIDE the window charges nothing', () => {
    // 2 hours before the slot — comfortably outside the 60-min window.
    const decision = resolveBookingFee({
      ...base,
      action: 'CANCEL',
      now: new Date('2026-07-01T08:00:00.000Z'),
    });
    expect(decision).toEqual({ kind: 'NONE', amountMinor: 0 });
  });

  it('the window boundary is inclusive (now === windowOpensAt charges the fee)', () => {
    // Exactly 60 min before — the window opens at this instant.
    const decision = resolveBookingFee({
      ...base,
      action: 'CANCEL',
      now: new Date('2026-07-01T09:00:00.000Z'),
    });
    expect(decision).toEqual({ kind: 'LATE_CANCEL_FEE', amountMinor: 20000 });
  });

  it('a zero configured no-show fee yields NONE', () => {
    const decision = resolveBookingFee({
      ...base,
      noShowFeeMinor: 0,
      action: 'NO_SHOW',
      now: new Date('2026-07-01T10:30:00.000Z'),
    });
    expect(decision).toEqual({ kind: 'NONE', amountMinor: 0 });
  });

  it('a zero configured late-cancel fee inside the window yields NONE', () => {
    const decision = resolveBookingFee({
      ...base,
      lateCancelFeeMinor: 0,
      action: 'CANCEL',
      now: new Date('2026-07-01T09:30:00.000Z'),
    });
    expect(decision).toEqual({ kind: 'NONE', amountMinor: 0 });
  });
});
