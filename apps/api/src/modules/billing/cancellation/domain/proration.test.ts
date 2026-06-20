import { describe, expect, it } from 'vitest';

import { proration } from './proration';

const d = (iso: string): Date => new Date(iso);

describe('proration (042 — whole-calendar-day fraction, FR-010)', () => {
  const periodStart = d('2026-06-01T00:00:00.000Z');
  const periodEnd = d('2026-07-01T00:00:00.000Z'); // 30-day period

  it('mid-period cancel refunds the unused full-day fraction (cancel day consumed)', () => {
    // Cancel on day 10 (2026-06-10). Consumed = 10 days (day 1..10), unused = 20/30.
    const refund = proration({
      periodChargeCents: 30000,
      periodStart,
      periodEnd,
      cancelAt: d('2026-06-10T12:00:00.000Z'),
      cancelDayConsumed: true,
    });
    expect(refund).toBe(20000); // 30000 * 20/30
  });

  it('cancel-day-NOT-consumed refunds one more day', () => {
    const refund = proration({
      periodChargeCents: 30000,
      periodStart,
      periodEnd,
      cancelAt: d('2026-06-10T12:00:00.000Z'),
      cancelDayConsumed: false,
    });
    expect(refund).toBe(21000); // 30000 * 21/30
  });

  it('cancel on the last day refunds ~one day (or zero), never negative', () => {
    const refund = proration({
      periodChargeCents: 30000,
      periodStart,
      periodEnd,
      cancelAt: d('2026-06-30T23:00:00.000Z'),
      cancelDayConsumed: true,
    });
    expect(refund).toBe(0); // all 30 days consumed
    expect(refund).toBeGreaterThanOrEqual(0);
  });

  it('cancel at or before the period start refunds the full charge, clamped to the charge', () => {
    const refund = proration({
      periodChargeCents: 30000,
      periodStart,
      periodEnd,
      cancelAt: d('2026-05-15T00:00:00.000Z'),
      cancelDayConsumed: true,
    });
    expect(refund).toBe(30000);
  });

  it('a fully-consumed period prorates to zero', () => {
    const refund = proration({
      periodChargeCents: 30000,
      periodStart,
      periodEnd,
      cancelAt: d('2026-07-05T00:00:00.000Z'),
      cancelDayConsumed: true,
    });
    expect(refund).toBe(0);
  });

  it('rounds to the minor unit (integer paise) and never exceeds the period charge', () => {
    // 7-day period, cancel after day 1: unused 6/7 of 10000 = 8571.43 → 8571.
    const refund = proration({
      periodChargeCents: 10000,
      periodStart: d('2026-06-01T00:00:00.000Z'),
      periodEnd: d('2026-06-08T00:00:00.000Z'),
      cancelAt: d('2026-06-01T10:00:00.000Z'),
      cancelDayConsumed: true,
    });
    expect(Number.isInteger(refund)).toBe(true);
    expect(refund).toBe(8571);
    expect(refund).toBeLessThanOrEqual(10000);
  });

  it('the day-count is taken in the organization timezone', () => {
    // Cancel at 2026-06-10T20:00Z is still 2026-06-11 in Asia/Kolkata (+5:30). With the cancel day
    // consumed, IST consumes 11 days vs UTC's 10 — so the IST refund is one day less.
    const utc = proration({
      periodChargeCents: 30000,
      periodStart,
      periodEnd,
      cancelAt: d('2026-06-10T20:00:00.000Z'),
      tz: 'UTC',
      cancelDayConsumed: true,
    });
    const ist = proration({
      periodChargeCents: 30000,
      periodStart,
      periodEnd,
      cancelAt: d('2026-06-10T20:00:00.000Z'),
      tz: 'Asia/Kolkata',
      cancelDayConsumed: true,
    });
    expect(utc).toBe(20000); // consumed 10 days
    expect(ist).toBe(19000); // consumed 11 days (already 2026-06-11 in IST)
  });

  it('a zero or invalid charge prorates to zero', () => {
    expect(proration({ periodChargeCents: 0, periodStart, periodEnd, cancelAt: periodStart })).toBe(
      0,
    );
  });
});
