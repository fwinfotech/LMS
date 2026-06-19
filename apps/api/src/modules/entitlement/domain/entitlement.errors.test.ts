import { describe, expect, it } from 'vitest';

import { CourseNotEnrollableError, EnrollForbiddenError } from '../../enrollments/domain/errors';
import { EntitlementUnavailableError } from './entitlement.errors';

describe('EntitlementUnavailableError (035, SC-005)', () => {
  it('carries the stable code ENTITLEMENT_UNAVAILABLE and kind forbidden', () => {
    const err = new EntitlementUnavailableError();
    expect(err.code).toBe('ENTITLEMENT_UNAVAILABLE');
    expect(err.kind).toBe('forbidden');
  });

  it('is distinct from not-authorized (FORBIDDEN) and not-enrolled (NOT_FOUND)', () => {
    const unavailable = new EntitlementUnavailableError();
    expect(unavailable.code).not.toBe(new EnrollForbiddenError().code); // FORBIDDEN
    expect(unavailable.code).not.toBe(new CourseNotEnrollableError().code); // NOT_FOUND
    // Same HTTP family as not-authorized (403) but a different machine-readable reason.
    expect(unavailable.kind).toBe(new EnrollForbiddenError().kind);
    expect(unavailable.kind).not.toBe(new CourseNotEnrollableError().kind);
  });
});
