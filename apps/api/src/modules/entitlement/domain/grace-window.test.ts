import { describe, expect, it } from 'vitest';

import { graceWindowMs, resolveGraceWindow } from './grace-window';
import { allow, refuse } from './resolver-decision';

describe('resolveGraceWindow (039)', () => {
  it('clamps undefined to 0 (fail-closed default)', () => {
    expect(resolveGraceWindow(undefined)).toBe(0);
  });

  it('clamps negatives to 0', () => {
    expect(resolveGraceWindow(-5)).toBe(0);
  });

  it('floors fractional hours', () => {
    expect(resolveGraceWindow(2.9)).toBe(2);
  });

  it('passes through a non-negative integer', () => {
    expect(resolveGraceWindow(48)).toBe(48);
  });

  it('graceWindowMs converts hours to milliseconds', () => {
    expect(graceWindowMs(0)).toBe(0);
    expect(graceWindowMs(1)).toBe(3_600_000);
    expect(graceWindowMs(-3)).toBe(0);
  });
});

describe('EntitlementDecision shape (039)', () => {
  it('allow carries no reason', () => {
    expect(allow()).toEqual({ allowed: true });
  });

  it('refuse carries the distinct entitlement_required reason', () => {
    expect(refuse()).toEqual({ allowed: false, reason: 'entitlement_required' });
  });
});
