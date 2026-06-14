import { ValidationFailedError } from '@repo/shared-kernel';
import { describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../auth/application/policy.service';
import { InvitationExpiredError, InvitationNotPendingError } from './domain/errors';
import { Invitation } from './domain/invitation';
import {
  assertAvatarUrl,
  assertDisplayName,
  assertLocale,
  assertPhone,
  assertTimezone,
} from './domain/profile';

const now = new Date('2026-06-14T00:00:00Z');
const hour = 60 * 60 * 1000;

const issue = (expiresInMs = 24 * hour) =>
  Invitation.issue({
    id: 'i1',
    tenantId: 't1',
    email: 'invitee@x.io',
    role: 'learner',
    tokenHash: 'h',
    invitedBy: 'admin1',
    expiresAt: new Date(now.getTime() + expiresInMs),
    occurredAt: now,
  });

describe('profile field validation (FR-002/005)', () => {
  it('display name is trimmed and bounded', () => {
    expect(assertDisplayName('  Ada  ')).toBe('Ada');
    expect(() => assertDisplayName('')).toThrow(ValidationFailedError);
    expect(() => assertDisplayName('x'.repeat(101))).toThrow(ValidationFailedError);
  });
  it('phone accepts E.164-ish, rejects junk', () => {
    expect(assertPhone('+91 98765 43210')).toBe('+91 98765 43210');
    expect(() => assertPhone('not-a-phone!!')).toThrow(ValidationFailedError);
  });
  it('avatar must be an http(s) URL', () => {
    expect(assertAvatarUrl('https://cdn.x.io/a.png')).toBe('https://cdn.x.io/a.png');
    expect(() => assertAvatarUrl('javascript:alert(1)')).toThrow(ValidationFailedError);
    expect(() => assertAvatarUrl('nope')).toThrow(ValidationFailedError);
  });
  it('locale and timezone are validated', () => {
    expect(assertLocale('en-IN')).toBe('en-IN');
    expect(() => assertLocale('English')).toThrow(ValidationFailedError);
    expect(assertTimezone('Asia/Kolkata')).toBe('Asia/Kolkata');
    expect(() => assertTimezone('Mars/Phobos')).toThrow(ValidationFailedError);
  });
});

describe('Invitation state machine (FR-006/008/010)', () => {
  it('issues pending and emits MemberInvited', () => {
    const inv = issue();
    expect(inv.status).toBe('pending');
    expect(inv.pullEvents().map((e) => e.name)).toContain('MemberInvited');
  });
  it('accepts while pending and within the window', () => {
    const inv = issue();
    inv.pullEvents();
    inv.accept(new Date(now.getTime() + hour));
    expect(inv.status).toBe('accepted');
    expect(inv.pullEvents().map((e) => e.name)).toContain('InvitationAccepted');
  });
  it('refuses acceptance after expiry', () => {
    const inv = issue(hour);
    expect(() => inv.accept(new Date(now.getTime() + 2 * hour))).toThrow(InvitationExpiredError);
  });
  it('refuses acceptance/revocation when not pending', () => {
    const inv = issue();
    inv.accept(new Date(now.getTime() + hour));
    expect(() => inv.accept(new Date(now.getTime() + hour))).toThrow(InvitationNotPendingError);
    expect(() => inv.revoke(new Date(now.getTime() + hour))).toThrow(InvitationNotPendingError);
  });
  it('revokes a pending invitation', () => {
    const inv = issue();
    inv.pullEvents();
    inv.revoke(new Date(now.getTime() + hour));
    expect(inv.status).toBe('revoked');
    expect(inv.pullEvents().map((e) => e.name)).toContain('InvitationRevoked');
  });
});

describe('PolicyService.canManageMembers (FR-011/014)', () => {
  const policy = new PolicyService();
  const who = (role: Principal['role'], tenantId = 't1'): Principal => ({
    accountId: 'a',
    tenantId,
    role,
  });
  it('super-admin manages any org; org-admin only their own; instructors/learners cannot', () => {
    expect(policy.canManageMembers(who('super_admin'), 'other')).toBe(true);
    expect(policy.canManageMembers(who('org_admin'), 't1')).toBe(true);
    expect(policy.canManageMembers(who('org_admin'), 'other')).toBe(false);
    expect(policy.canManageMembers(who('instructor'), 't1')).toBe(false);
    expect(policy.canManageMembers(who('learner'), 't1')).toBe(false);
  });
});
