import { describe, expect, it } from 'vitest';

import { formatCurrency, formatDateTime, formatNumber } from './format';

describe('formatting (FR-006/FR-008)', () => {
  it('formats INR with Indian digit grouping by default', () => {
    const out = formatCurrency(1234567.5);
    expect(out).toContain('₹');
    expect(out).toContain('12,34,567');
  });

  it('groups numbers per Indian conventions', () => {
    expect(formatNumber(1234567)).toBe('12,34,567');
  });

  it('renders the same instant differently per timezone (store-UTC/render-local)', () => {
    const instant = new Date('2026-06-14T18:30:00.000Z');
    const ist = formatDateTime(instant, { timeZone: 'Asia/Kolkata' });
    const utc = formatDateTime(instant, { timeZone: 'UTC' });
    expect(ist).not.toBe(utc);
    expect(ist).toContain('15'); // 18:30Z is 00:00 next day in IST
  });
});
