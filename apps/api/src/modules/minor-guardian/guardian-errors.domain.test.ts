import { describe, expect, it } from 'vitest';

import {
  GuardianLinkStateError,
  GuardianVerificationFailedError,
  MinorAccessDeniedError,
  MinorBannedCategoryError,
  NotYourWardError,
} from './domain/errors';

describe('guardian typed errors carry machine-readable codes + kinds', () => {
  it('GuardianVerificationFailedError → forbidden / guardian_verification_failed', () => {
    const e = new GuardianVerificationFailedError();
    expect(e.kind).toBe('forbidden');
    expect(e.code).toBe('GUARDIAN_VERIFICATION_FAILED');
  });

  it('NotYourWardError → forbidden / not_your_ward', () => {
    const e = new NotYourWardError();
    expect(e.kind).toBe('forbidden');
    expect(e.code).toBe('NOT_YOUR_WARD');
  });

  it('MinorBannedCategoryError → forbidden / minor_banned_category', () => {
    const e = new MinorBannedCategoryError('analytics');
    expect(e.kind).toBe('forbidden');
    expect(e.code).toBe('MINOR_BANNED_CATEGORY');
    expect(e.details[0]?.message).toBe('minor_banned_category');
  });

  it('MinorAccessDeniedError → forbidden / minor_access_denied', () => {
    const e = new MinorAccessDeniedError();
    expect(e.kind).toBe('forbidden');
    expect(e.code).toBe('MINOR_ACCESS_DENIED');
  });

  it('GuardianLinkStateError → invalid_state_transition (409)', () => {
    const e = new GuardianLinkStateError('already active');
    expect(e.kind).toBe('invalid_state_transition');
    expect(e.code).toBe('INVALID_STATE');
  });
});
