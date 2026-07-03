import { Injectable } from '@nestjs/common';

import { atLeast, type RoleName } from '../domain/role';

export interface Principal {
  accountId: string;
  tenantId: string;
  role: RoleName;
}

export interface ResourceRef {
  tenantId: string;
  ownerId?: string | null;
}

/**
 * Canonical RBAC + resource-ownership ability layer (FR-010/011/012). Authorization decisions live
 * in the application layer; controllers only consult this. Features 010/014/018/029 compose into it.
 */
@Injectable()
export class PolicyService {
  /** Manage another member's role: same org (or super-admin), and rank high enough for the target. */
  canManageRole(actor: Principal, targetTenantId: string, targetRole: RoleName): boolean {
    if (actor.role === 'super_admin') return true;
    if (actor.tenantId !== targetTenantId) return false;
    return atLeast(actor.role, 'org_admin') && atLeast(actor.role, targetRole);
  }

  /** Manage people in an org (invite, role/status changes): super-admin anywhere, org-admins in-org. */
  canManageMembers(actor: Principal, targetTenantId: string): boolean {
    if (actor.role === 'super_admin') return true;
    return actor.tenantId === targetTenantId && atLeast(actor.role, 'org_admin');
  }

  /**
   * Platform-level tenant administration — create / list-all / suspend / archive organizations (008,
   * review C1). These are cross-tenant lifecycle actions, so they are gated to `super_admin` only; an
   * org_owner can run their own org's *settings* (see `canManageOrganization`) but cannot mint, list, or
   * suspend tenants.
   */
  canAdministerPlatform(actor: Principal): boolean {
    return actor.role === 'super_admin';
  }

  /** Manage one org's profile / branding / departments / policies: super-admin anywhere, org-admins in-org. */
  canManageOrganization(actor: Principal, orgId: string): boolean {
    if (actor.role === 'super_admin') return true;
    return actor.tenantId === orgId && atLeast(actor.role, 'org_admin');
  }

  /** View one org's own profile / departments / policies: super-admin anywhere, any member of that org. */
  canViewOrganization(actor: Principal, orgId: string): boolean {
    return actor.role === 'super_admin' || actor.tenantId === orgId;
  }

  /** Manage a resource: super-admin anywhere; org-admins within their org; instructors only their own. */
  canManageResource(actor: Principal, resource: ResourceRef): boolean {
    if (actor.role === 'super_admin') return true;
    if (actor.tenantId !== resource.tenantId) return false;
    if (atLeast(actor.role, 'org_admin')) return true;
    if (actor.role === 'instructor') return resource.ownerId === actor.accountId;
    return false;
  }

  /** Access content: staff within the org; learners only what they're enrolled in (FR-011). */
  canAccessEnrolled(actor: Principal, resource: ResourceRef, isEnrolled: boolean): boolean {
    if (actor.role === 'super_admin') return true;
    if (actor.tenantId !== resource.tenantId) return false;
    if (atLeast(actor.role, 'instructor')) return true;
    return isEnrolled;
  }

  /**
   * 053 operator recovery: the platform-operator authority, fail-closed. It is DELIBERATELY NOT a rung in
   * the role ladder and is NOT implied by org_admin — recovery touches DLQ replay, data-subject erasure,
   * and legal holds, so it is gated to either the platform-level `super_admin` role or an EXPLICIT,
   * non-revoked operator grant (`hasLiveGrant`). Every other actor — including an org_admin without the
   * grant — is denied (FR-014, SC-007). The grant existence is resolved by the caller from the operator-
   * grant store; this method keeps the decision pure.
   */
  canOperateRecovery(actor: Principal, hasLiveGrant: boolean): boolean {
    if (actor.role === 'super_admin') return true;
    return hasLiveGrant;
  }
}
