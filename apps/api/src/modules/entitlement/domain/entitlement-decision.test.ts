import { describe, expect, it } from 'vitest';

import { allowDecision, denyDecision, toAccessRequirement } from './entitlement-decision';

describe('EntitlementDecision value objects (035)', () => {
  it('a grant decision has no reason; a refusal always carries entitlement_unavailable', () => {
    const grant = allowDecision('provider');
    expect(grant.allowed).toBe(true);
    expect(grant.reason).toBeUndefined();

    const refusal = denyDecision('fallback');
    expect(refusal.allowed).toBe(false);
    expect(refusal.reason).toBe('entitlement_unavailable');
  });

  it('records the source that answered the decision', () => {
    expect(allowDecision('provider').source).toBe('provider');
    expect(allowDecision('fallback').source).toBe('fallback');
    expect(denyDecision('fallback').source).toBe('fallback');
  });

  it('parses a stored access-requirement, coercing anything but "free" to "paid" (fail-closed)', () => {
    expect(toAccessRequirement('free')).toBe('free');
    expect(toAccessRequirement('paid')).toBe('paid');
    // Fail-closed: a typo, null, or a future/unknown value must NOT downgrade a paid resource to free.
    expect(toAccessRequirement('Free')).toBe('paid');
    expect(toAccessRequirement('')).toBe('paid');
    expect(toAccessRequirement(undefined)).toBe('paid');
    expect(toAccessRequirement(null)).toBe('paid');
    expect(toAccessRequirement('premium')).toBe('paid');
  });
});
