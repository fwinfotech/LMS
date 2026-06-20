import { describe, expect, it } from 'vitest';

import { canCancel, canReschedule, canTransition, isSessionState } from './session-state';

describe('043 SessionState transitions', () => {
  it('allows the legal lifecycle transitions', () => {
    expect(canTransition('scheduled', 'live')).toBe(true);
    expect(canTransition('live', 'ended')).toBe(true);
    expect(canTransition('scheduled', 'cancelled')).toBe(true);
    expect(canTransition('live', 'cancelled')).toBe(true);
  });

  it('refuses illegal transitions and terminal states', () => {
    expect(canTransition('scheduled', 'ended')).toBe(false);
    expect(canTransition('ended', 'live')).toBe(false);
    expect(canTransition('cancelled', 'live')).toBe(false);
    expect(canTransition('ended', 'cancelled')).toBe(false);
  });

  it('permits reschedule ONLY from scheduled', () => {
    expect(canReschedule('scheduled')).toBe(true);
    expect(canReschedule('live')).toBe(false);
    expect(canReschedule('ended')).toBe(false);
    expect(canReschedule('cancelled')).toBe(false);
  });

  it('permits cancel from scheduled or live, not from terminal states', () => {
    expect(canCancel('scheduled')).toBe(true);
    expect(canCancel('live')).toBe(true);
    expect(canCancel('ended')).toBe(false);
    expect(canCancel('cancelled')).toBe(false);
  });

  it('validates the state string', () => {
    expect(isSessionState('scheduled')).toBe(true);
    expect(isSessionState('bogus')).toBe(false);
  });
});
