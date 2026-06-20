import { describe, expect, it } from 'vitest';

import {
  holdState,
  isActive,
  LegalHoldAlreadyActiveError,
  LegalHoldForbiddenError,
  LegalHoldNotActiveError,
  LegalHoldNotFoundError,
} from './legal-hold';

describe('holdState (037, FR-016)', () => {
  it('is active while liftedAt is null', () => {
    expect(holdState({ liftedAt: null })).toBe('active');
    expect(isActive({ liftedAt: null })).toBe(true);
  });

  it('is lifted once liftedAt is set (no auto-expiry)', () => {
    expect(holdState({ liftedAt: new Date() })).toBe('lifted');
    expect(isActive({ liftedAt: new Date() })).toBe(false);
  });
});

describe('legal-hold typed errors (037)', () => {
  it('maps each error to its HTTP family and a stable code', () => {
    expect(new LegalHoldForbiddenError().kind).toBe('forbidden'); // 403
    expect(new LegalHoldForbiddenError().code).toBe('LEGAL_HOLD_FORBIDDEN');

    expect(new LegalHoldAlreadyActiveError().kind).toBe('conflict'); // 409
    expect(new LegalHoldAlreadyActiveError().code).toBe('LEGAL_HOLD_ALREADY_ACTIVE');

    expect(new LegalHoldNotActiveError().kind).toBe('conflict'); // 409
    expect(new LegalHoldNotActiveError().code).toBe('LEGAL_HOLD_NOT_ACTIVE');

    expect(new LegalHoldNotFoundError().kind).toBe('not_found'); // 404
    expect(new LegalHoldNotFoundError().code).toBe('LEGAL_HOLD_NOT_FOUND');
  });
});
