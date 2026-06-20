import { describe, expect, it } from 'vitest';

import { fireAt, isLeadTime, LEAD_TIMES } from './lead-time';

describe('033 LeadTime math (clock-free, pure)', () => {
  const due = new Date('2026-06-20T12:00:00.000Z');

  it('fireAt = dueAt − 24h for h24', () => {
    expect(fireAt(due, 'h24').toISOString()).toBe('2026-06-19T12:00:00.000Z');
  });

  it('fireAt = dueAt − 1h for h1', () => {
    expect(fireAt(due, 'h1').toISOString()).toBe('2026-06-20T11:00:00.000Z');
  });

  it('there are exactly two fixed lead times', () => {
    expect([...LEAD_TIMES]).toEqual(['h24', 'h1']);
    expect(isLeadTime('h24')).toBe(true);
    expect(isLeadTime('h12')).toBe(false);
  });
});
