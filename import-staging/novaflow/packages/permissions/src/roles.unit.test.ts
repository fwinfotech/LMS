import { describe, expect, it } from 'vitest';

import { canAssignRole, highestAssignableRole } from './policy';
import { atLeast, can, isRole } from './roles';

describe('roles', () => {
  it('atLeast respects the hierarchy', () => {
    expect(atLeast('org_admin', 'member')).toBe(true);
    expect(atLeast('member', 'org_admin')).toBe(false);
    expect(atLeast('super_admin', 'org_owner')).toBe(true);
    expect(atLeast('member', 'member')).toBe(true);
  });

  it('can maps actions to minimum roles', () => {
    expect(can('member', 'node:create')).toBe(true);
    expect(can('guest', 'node:create')).toBe(false);
    expect(can('guest', 'node:read')).toBe(true);
    expect(can('org_admin', 'member:manage')).toBe(true);
    expect(can('member', 'member:manage')).toBe(false);
  });

  it('gates analytics:read at member (guest denied, member+ allowed) — 048 FR-008/FR-015', () => {
    expect(can('guest', 'analytics:read')).toBe(false);
    expect(can('member', 'analytics:read')).toBe(true);
    expect(can('org_admin', 'analytics:read')).toBe(true);
    expect(can('org_owner', 'analytics:read')).toBe(true);
  });

  it('gates conflict:read/conflict:resolve at member (guest denied, member+ allowed) — 052 FR-008/FR-009', () => {
    for (const action of ['conflict:read', 'conflict:resolve'] as const) {
      expect(can('guest', action)).toBe(false);
      expect(can('member', action)).toBe(true);
      expect(can('org_admin', action)).toBe(true);
      expect(can('org_owner', action)).toBe(true);
    }
  });

  it('gates audit:read at org_admin (member denied, admin+ allowed) — 042 FR-012', () => {
    expect(can('guest', 'audit:read')).toBe(false);
    expect(can('member', 'audit:read')).toBe(false);
    expect(can('org_admin', 'audit:read')).toBe(true);
    expect(can('org_owner', 'audit:read')).toBe(true);
    expect(can('super_admin', 'audit:read')).toBe(true);
  });

  it('isRole validates role strings', () => {
    expect(isRole('member')).toBe(true);
    expect(isRole('root')).toBe(false);
  });

  it('058: attachment actions deny guest, allow member/admin/owner (FR-014)', () => {
    for (const action of ['attachment:create', 'attachment:read', 'attachment:remove'] as const) {
      expect(can('guest', action)).toBe(false);
      expect(can('member', action)).toBe(true);
      expect(can('org_admin', action)).toBe(true);
      expect(can('org_owner', action)).toBe(true);
      expect(can('super_admin', action)).toBe(true);
    }
  });

  it('highestAssignableRole caps grants at the actor own role (no upward grant, FR-021)', () => {
    expect(highestAssignableRole('org_admin')).toBe('org_admin');
    expect(highestAssignableRole('org_owner')).toBe('org_owner');
    // An admin may assign member/admin but not owner; an owner may assign up to owner.
    expect(canAssignRole('org_admin', 'member')).toBe(true);
    expect(canAssignRole('org_admin', 'org_admin')).toBe(true);
    expect(canAssignRole('org_admin', 'org_owner')).toBe(false);
    expect(canAssignRole('org_owner', 'org_owner')).toBe(true);
    expect(canAssignRole('member', 'org_admin')).toBe(false);
  });
});
