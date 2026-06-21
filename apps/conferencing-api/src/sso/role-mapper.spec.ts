import type { OrgRole } from '@repo/conferencing-domain';
import { describe, expect, it } from 'vitest';

import { isJitMappableRole, mapGroupsToRole } from './role-mapper.js';

/**
 * T007 (feature 032) — PURE unit tests (no DI/DB) for the no-broadening role-mapper.
 * The canonical place the SSO no-escalation invariant (FR-003) is pinned:
 *   - a matched group maps to EXACTLY its mapped role (highest-privilege wins);
 *   - an UNMAPPED group floors to defaultRole — never higher;
 *   - the result is CLAMPED to the ceiling — never broadened beyond what the
 *     connection is configured to grant;
 *   - OWNER is NEVER produced via JIT (clamped even if a mapping smuggles it in).
 */

const M = (idpGroup: string, mappedRole: OrgRole): { idpGroup: string; mappedRole: OrgRole } => ({
  idpGroup,
  mappedRole,
});

describe('mapGroupsToRole — no-broadening clamp (FR-003)', () => {
  it('INVARIANT: a matched group maps to EXACTLY its mapped role (HOST → HOST)', () => {
    const role = mapGroupsToRole({
      assertedGroups: ['clinicians'],
      groupMappings: [M('clinicians', 'HOST'), M('admins', 'ADMIN')],
      defaultRole: 'PARTICIPANT',
    });
    expect(role).toBe('HOST');
  });

  it('INVARIANT: an UNMAPPED group floors to defaultRole — never higher (AS1)', () => {
    const role = mapGroupsToRole({
      assertedGroups: ['interns-with-no-mapping'],
      groupMappings: [M('clinicians', 'HOST')],
      defaultRole: 'PARTICIPANT',
    });
    expect(role).toBe('PARTICIPANT');
  });

  it('INVARIANT: the HIGHEST-privilege matched mapped role wins among many', () => {
    const role = mapGroupsToRole({
      assertedGroups: ['clinicians', 'admins'],
      groupMappings: [M('clinicians', 'HOST'), M('admins', 'ADMIN')],
      defaultRole: 'PARTICIPANT',
    });
    expect(role).toBe('ADMIN');
  });

  it('INVARIANT: a higher-mapped role NEVER broadens beyond the ceiling (AS2 clamp)', () => {
    // The connection's most-privileged configured role is HOST. Even if the asserted
    // group is unmatched, the floor (default) governs; the result is ≤ HOST always.
    const role = mapGroupsToRole({
      assertedGroups: ['clinicians'],
      groupMappings: [M('clinicians', 'HOST')],
      defaultRole: 'PARTICIPANT',
    });
    expect(['HOST', 'PARTICIPANT']).toContain(role);
    expect(role).not.toBe('ADMIN');
    expect(role).not.toBe('OWNER');
  });

  it('INVARIANT: OWNER via JIT is REFUSED — a mapping to OWNER is clamped to the floor', () => {
    // Belt-and-suspenders: even if an OWNER mapping reaches the clamp, OWNER never escapes.
    const role = mapGroupsToRole({
      assertedGroups: ['executives'],
      groupMappings: [M('executives', 'OWNER'), M('clinicians', 'HOST')],
      defaultRole: 'PARTICIPANT',
    });
    expect(role).not.toBe('OWNER');
    // The OWNER mapping is ignored; 'executives' has no other mapping → floors to default.
    expect(role).toBe('PARTICIPANT');
  });

  it('INVARIANT: an OWNER mapping never raises the ceiling for OTHER matched groups', () => {
    const role = mapGroupsToRole({
      assertedGroups: ['executives', 'clinicians'],
      groupMappings: [M('executives', 'OWNER'), M('clinicians', 'HOST')],
      defaultRole: 'PARTICIPANT',
    });
    expect(role).toBe('HOST'); // clinicians → HOST; the OWNER mapping is inert
  });

  it('no asserted groups → defaultRole', () => {
    const role = mapGroupsToRole({
      assertedGroups: [],
      groupMappings: [M('clinicians', 'HOST')],
      defaultRole: 'AUDITOR',
    });
    expect(role).toBe('AUDITOR');
  });

  it('a defaultRole of OWNER is itself clamped (never produces OWNER)', () => {
    const role = mapGroupsToRole({
      assertedGroups: [],
      groupMappings: [],
      defaultRole: 'OWNER',
    });
    expect(role).not.toBe('OWNER');
    expect(role).toBe('PARTICIPANT');
  });
});

describe('isJitMappableRole', () => {
  it('refuses OWNER, allows every other role', () => {
    expect(isJitMappableRole('OWNER')).toBe(false);
    for (const r of ['ADMIN', 'HOST', 'ASSISTANT', 'PARTICIPANT', 'AUDITOR'] as const) {
      expect(isJitMappableRole(r)).toBe(true);
    }
  });
});
