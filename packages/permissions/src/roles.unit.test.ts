import { describe, expect, it } from 'vitest';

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

  it('isRole validates role strings', () => {
    expect(isRole('member')).toBe(true);
    expect(isRole('root')).toBe(false);
  });
});
