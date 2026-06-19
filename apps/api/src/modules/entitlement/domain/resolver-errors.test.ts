import { describe, expect, it } from 'vitest';

import {
  EntitlementForbiddenError,
  EntitlementRequiredError,
  NoSeatsAvailableError,
  SeatGrantNotFoundError,
} from './resolver-errors';

describe('039 resolver typed errors — code/kind mapping', () => {
  it('EntitlementRequiredError is forbidden / ENTITLEMENT_REQUIRED (distinct from FORBIDDEN/NOT_FOUND)', () => {
    const e = new EntitlementRequiredError();
    expect(e.kind).toBe('forbidden');
    expect(e.code).toBe('ENTITLEMENT_REQUIRED');
  });

  it('EntitlementForbiddenError is forbidden / FORBIDDEN', () => {
    const e = new EntitlementForbiddenError();
    expect(e.kind).toBe('forbidden');
    expect(e.code).toBe('FORBIDDEN');
  });

  it('SeatGrantNotFoundError is not_found / NOT_FOUND', () => {
    const e = new SeatGrantNotFoundError();
    expect(e.kind).toBe('not_found');
    expect(e.code).toBe('NOT_FOUND');
  });

  it('NoSeatsAvailableError is conflict / NO_SEATS_AVAILABLE (409)', () => {
    const e = new NoSeatsAvailableError();
    expect(e.kind).toBe('conflict');
    expect(e.code).toBe('NO_SEATS_AVAILABLE');
  });
});
