import { ORG_ROLES, type OrgRole } from '@repo/conferencing-domain';

/**
 * T007 (feature 032) — the PURE no-broadening role-mapper (FR-003, the no-escalation
 * invariant; the credential-secret `assertScopeWithinBounds` discipline). No I/O, no
 * Nest DI — exercised directly by role-mapper.spec.ts.
 *
 * An SSO login grants EXACTLY the group-mapped role, NEVER a broadening:
 *   - the HIGHEST-privilege role among the assertion's matched groups wins;
 *   - an UNMAPPED group (no match) falls to the connection's `defaultRole` FLOOR;
 *   - the result is CLAMPED to the connection ceiling — it can never exceed the most-
 *     privileged role the connection is configured to grant (defaultRole ∪ mappings);
 *   - OWNER is NEVER produced via JIT — Owner is human-only. A mapping to OWNER is
 *     rejected at mapping-creation (the DTO + service) AND clamped here (belt-and-
 *     suspenders): a group claiming OWNER is treated as if unmapped (floors to default).
 *
 * Privilege ordering is the ORG_ROLES index (OWNER=0 most-privileged …). A LOWER index
 * is MORE privileged; "highest role" = the minimum index; "clamp to ceiling" = never
 * below the ceiling's index (never more privileged than the ceiling).
 */

/** The OWNER role is never JIT-mintable — Owner is human-only (the no-broadening floor). */
export const OWNER_ROLE: OrgRole = 'OWNER';

function rank(role: OrgRole): number {
  return ORG_ROLES.indexOf(role);
}

/** True when `a` is MORE privileged than `b` (a lower ORG_ROLES index). */
function morePrivileged(a: OrgRole, b: OrgRole): boolean {
  return rank(a) < rank(b);
}

/**
 * True iff a mapped role is a legal JIT target: any of the six roles EXCEPT OWNER.
 * Used by the group-mapping creation guard (reject OWNER at write time) and here.
 */
export function isJitMappableRole(role: OrgRole): boolean {
  return role !== OWNER_ROLE;
}

export interface RoleMapperInput {
  /** The IdP group/role claims from the verified assertion. */
  readonly assertedGroups: readonly string[];
  /** The connection's per-group → role mappings (idpGroup → mappedRole). */
  readonly groupMappings: ReadonlyArray<{
    readonly idpGroup: string;
    readonly mappedRole: OrgRole;
  }>;
  /** The connection's defaultRole — the clamp FLOOR for an unmapped group. */
  readonly defaultRole: OrgRole;
}

/**
 * The clamp. Returns the role a JIT login provisions: the highest-privilege matched
 * mapped role (excluding OWNER), defaulting to `defaultRole`, clamped to the ceiling
 * (the most-privileged role the connection is configured to grant). OWNER never escapes.
 */
export function mapGroupsToRole(input: RoleMapperInput): OrgRole {
  const { assertedGroups, groupMappings, defaultRole } = input;

  // The ceiling = the most-privileged role the connection is configured to grant: the
  // most privileged of defaultRole and every (non-OWNER) mapped role. OWNER mappings are
  // excluded (belt-and-suspenders: a stored OWNER mapping can never raise the ceiling).
  let ceiling: OrgRole = isJitMappableRole(defaultRole) ? defaultRole : 'PARTICIPANT';
  for (const m of groupMappings) {
    if (isJitMappableRole(m.mappedRole) && morePrivileged(m.mappedRole, ceiling)) {
      ceiling = m.mappedRole;
    }
  }

  // The matched role = the most-privileged (non-OWNER) mapped role whose idpGroup the
  // assertion asserts. No match → the defaultRole floor (never OWNER).
  const assertedSet = new Set(assertedGroups);
  let matched: OrgRole = isJitMappableRole(defaultRole) ? defaultRole : 'PARTICIPANT';
  for (const m of groupMappings) {
    if (
      assertedSet.has(m.idpGroup) &&
      isJitMappableRole(m.mappedRole) &&
      morePrivileged(m.mappedRole, matched)
    ) {
      matched = m.mappedRole;
    }
  }

  // Clamp: never more privileged than the ceiling (no-broadening). matched is already
  // ≤ ceiling by construction, but the clamp makes the invariant explicit + total.
  return morePrivileged(matched, ceiling) ? ceiling : matched;
}
