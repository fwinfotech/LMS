import { describe, expect, it } from 'vitest';

import { computeJoinWindow } from './join-window';

describe('043 JoinWindow math', () => {
  const start = new Date('2026-07-01T10:00:00.000Z');

  it('opens preOpen min before start and closes postEnd min after the expected end (defaults 15/30)', () => {
    const w = computeJoinWindow(start, 60, { preOpenMinutes: 15, postEndMinutes: 30 });
    expect(w.opensAt.toISOString()).toBe('2026-07-01T09:45:00.000Z'); // -15m
    expect(w.closesAt.toISOString()).toBe('2026-07-01T11:30:00.000Z'); // +60m +30m
  });

  it('respects custom org window config', () => {
    const w = computeJoinWindow(start, 30, { preOpenMinutes: 5, postEndMinutes: 10 });
    expect(w.opensAt.toISOString()).toBe('2026-07-01T09:55:00.000Z'); // -5m
    expect(w.closesAt.toISOString()).toBe('2026-07-01T10:40:00.000Z'); // +30m +10m
  });
});
