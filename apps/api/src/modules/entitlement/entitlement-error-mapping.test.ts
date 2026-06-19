import { describe, expect, it } from 'vitest';

import { mapDomainError } from '../../common/http/domain-error.mapper';
import { CourseNotEnrollableError, EnrollForbiddenError } from '../enrollments/domain/errors';
import { EntitlementUnavailableError } from './domain/entitlement.errors';

describe('EntitlementUnavailableError → HTTP envelope (035, T051/SC-005)', () => {
  it('maps to 403 with code ENTITLEMENT_UNAVAILABLE, a message and the correlation id', () => {
    const r = mapDomainError(new EntitlementUnavailableError(), 'cid-9');
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('ENTITLEMENT_UNAVAILABLE');
    expect(r.body.error.message).toMatch(/purchase/i);
    expect(r.body.error.correlationId).toBe('cid-9');
  });

  it('is distinguishable from not-enrolled (404 NOT_FOUND) and not-authorized (403 FORBIDDEN)', () => {
    const notEnrolled = mapDomainError(new CourseNotEnrollableError(), 'c');
    const notAuthorized = mapDomainError(new EnrollForbiddenError(), 'c');
    const unavailable = mapDomainError(new EntitlementUnavailableError(), 'c');

    expect(notEnrolled.status).toBe(404);
    expect(notEnrolled.body.error.code).toBe('NOT_FOUND');
    expect(notAuthorized.status).toBe(403);
    expect(notAuthorized.body.error.code).toBe('FORBIDDEN');

    // Same 403 family as not-authorized, but a distinct machine-readable code.
    expect(unavailable.status).toBe(403);
    expect(unavailable.body.error.code).not.toBe(notAuthorized.body.error.code);
    expect(unavailable.body.error.code).not.toBe(notEnrolled.body.error.code);
  });
});
