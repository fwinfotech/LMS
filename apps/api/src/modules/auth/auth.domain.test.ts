import { ValidationFailedError } from '@repo/shared-kernel';
import { describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from './application/policy.service';
import { Account } from './domain/account';
import { assertPasswordStrength, EmailAddress } from './domain/email';
import { AccountLockedError, AccountNotVerifiedError } from './domain/errors';
import { atLeast, isRole, rankOf } from './domain/role';

const T = '00000000-0000-0000-0000-0000000000aa';
const now = new Date('2026-01-01T00:00:00Z');

const newAccount = () =>
  Account.register({ id: 'a1', tenantId: T, email: 'u@x.io', passwordHash: 'h', occurredAt: now });

describe('password strength (FR-006)', () => {
  it('rejects short or single-class passwords', () => {
    expect(() => assertPasswordStrength('short1')).toThrow(ValidationFailedError);
    expect(() => assertPasswordStrength('alllettersonly')).toThrow(ValidationFailedError);
    expect(() => assertPasswordStrength('1234567890')).toThrow(ValidationFailedError);
  });
  it('accepts a 10+ char mixed password', () => {
    expect(() => assertPasswordStrength('correct1horse')).not.toThrow();
  });
});

describe('EmailAddress VO', () => {
  it('normalizes and validates', () => {
    expect(EmailAddress.create('  User@Example.COM ').value).toBe('user@example.com');
    expect(() => EmailAddress.create('nope')).toThrow(ValidationFailedError);
  });
});

describe('Account aggregate (FR-002/004/008)', () => {
  it('registers pending+unverified and emits AccountRegistered', () => {
    const a = newAccount();
    const s = a.snapshot();
    expect(s.status).toBe('pending');
    expect(s.emailVerified).toBe(false);
    expect(s.role).toBe('learner');
    expect(a.pullEvents().map((e) => e.name)).toContain('AccountRegistered');
  });

  it('verifying activates the account', () => {
    const a = newAccount();
    a.pullEvents();
    a.verifyEmail(now);
    expect(a.snapshot().status).toBe('active');
    expect(a.snapshot().emailVerified).toBe(true);
    expect(a.pullEvents().map((e) => e.name)).toContain('AccountVerified');
  });

  it('locks after 5 failed logins and rejects until the window passes', () => {
    const a = newAccount();
    for (let i = 0; i < 5; i++) a.recordFailedLogin(now);
    expect(() => a.assertNotLocked(now)).toThrow(AccountLockedError);
    // window is 60s; a time past it is no longer locked
    expect(() => a.assertNotLocked(new Date(now.getTime() + 61_000))).not.toThrow();
  });

  it('a successful login clears failure state', () => {
    const a = newAccount();
    a.recordFailedLogin(now);
    a.recordSuccessfulLogin();
    expect(a.snapshot().failedLogins).toBe(0);
    expect(a.snapshot().lockedUntil).toBeNull();
  });

  it('assertActive rejects an unverified account', () => {
    expect(() => newAccount().assertActive()).toThrow(AccountNotVerifiedError);
  });

  it('changing password / role emits events', () => {
    const a = newAccount();
    a.pullEvents();
    a.changePassword('h2', now);
    a.assignRole('instructor', now);
    const names = a.pullEvents().map((e) => e.name);
    expect(names).toContain('PasswordChanged');
    expect(names).toContain('RoleChanged');
    expect(a.role).toBe('instructor');
  });
});

describe('role helpers', () => {
  it('ranks and compares roles', () => {
    expect(isRole('instructor')).toBe(true);
    expect(isRole('wizard')).toBe(false);
    expect(rankOf('super_admin')).toBeGreaterThan(rankOf('learner'));
    expect(atLeast('org_admin', 'instructor')).toBe(true);
    expect(atLeast('learner', 'instructor')).toBe(false);
  });
});

describe('PolicyService (FR-010/011/012)', () => {
  const policy = new PolicyService();
  const owner = (role: Principal['role'], tenantId = T): Principal => ({
    accountId: 'p',
    tenantId,
    role,
  });

  it('role management respects scope and rank', () => {
    expect(policy.canManageRole(owner('super_admin'), 'other-tenant', 'org_owner')).toBe(true);
    expect(policy.canManageRole(owner('org_admin'), T, 'learner')).toBe(true);
    expect(policy.canManageRole(owner('org_admin'), T, 'super_admin')).toBe(false);
    expect(policy.canManageRole(owner('org_admin'), 'other-tenant', 'learner')).toBe(false);
    expect(policy.canManageRole(owner('instructor'), T, 'learner')).toBe(false);
  });

  it('instructors manage only their own resources', () => {
    const i = owner('instructor');
    expect(policy.canManageResource(i, { tenantId: T, ownerId: 'p' })).toBe(true);
    expect(policy.canManageResource(i, { tenantId: T, ownerId: 'someone-else' })).toBe(false);
    expect(policy.canManageResource(owner('org_admin'), { tenantId: T, ownerId: 'x' })).toBe(true);
  });

  it('learners access only what they are enrolled in', () => {
    const l = owner('learner');
    expect(policy.canAccessEnrolled(l, { tenantId: T }, true)).toBe(true);
    expect(policy.canAccessEnrolled(l, { tenantId: T }, false)).toBe(false);
    expect(policy.canAccessEnrolled(owner('instructor'), { tenantId: T }, false)).toBe(true);
  });
});
