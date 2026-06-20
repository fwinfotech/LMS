import { describe, expect, it } from 'vitest';

import { joinState, type JoinStateInput } from './join-state';
import type { JoinWindowConfig } from './join-window';

const config: JoinWindowConfig = { preOpenMinutes: 15, postEndMinutes: 30 };
const start = new Date('2026-07-01T10:00:00.000Z');

const ready = (overrides: Partial<JoinStateInput> = {}): JoinStateInput => ({
  state: 'scheduled',
  provisioning: 'ready',
  joinUrl: 'https://join',
  startAt: start,
  expectedDurationMinutes: 60,
  ...overrides,
});

describe('043 joinState (pure, clock injected)', () => {
  it('cancelled when the session is cancelled', () => {
    expect(joinState(ready({ state: 'cancelled' }), config, start)).toBe('cancelled');
  });

  it('not_ready when provisioning is pending or there is no joinUrl', () => {
    expect(joinState(ready({ provisioning: 'pending_provider' }), config, start)).toBe('not_ready');
    expect(joinState(ready({ joinUrl: null }), config, start)).toBe('not_ready');
  });

  it('not_yet_open before the window opens', () => {
    const before = new Date('2026-07-01T09:30:00.000Z'); // opensAt is 09:45
    expect(joinState(ready(), config, before)).toBe('not_yet_open');
  });

  it('open exactly at opensAt and at closesAt (inclusive boundaries)', () => {
    expect(joinState(ready(), config, new Date('2026-07-01T09:45:00.000Z'))).toBe('open');
    expect(joinState(ready(), config, new Date('2026-07-01T11:30:00.000Z'))).toBe('open');
  });

  it('closed after the window closes', () => {
    expect(joinState(ready(), config, new Date('2026-07-01T11:30:00.001Z'))).toBe('closed');
  });
});
