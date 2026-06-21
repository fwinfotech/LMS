import type { Account, Membership, Organization } from '@repo/conferencing-db';
import type { Request } from 'express';

/**
 * The authenticated principal resolved by the guard chain — loaded fresh
 * from Postgres on EVERY request (DB-authoritative; what makes FR-011/FR-016
 * revocation/role changes effective immediately, research R7).
 */
/**
 * Feature 019 — a machine-credential principal (the public-API path). When set,
 * the actor was resolved by the MachineAuthGuard from an API key / OAuth JWT, NOT
 * a human session. It maps to the SAME six-role matrix via `membership.role`; the
 * PermissionsGuard additionally narrows by `permissionSubset` when non-empty (a
 * further narrowing, never a broadening). No new privilege path exists.
 */
export interface MachinePrincipal {
  readonly credentialId: string;
  /** Optional further-narrowing permission subset (empty = full mapped-role perms). */
  readonly permissionSubset: readonly string[];
}

export interface RequestActor {
  readonly accountId: string;
  readonly sessionId: string;
  readonly account: Account;
  /** The single ACTIVE membership (MVP single-org rule) or null. */
  readonly membership: (Membership & { organization: Organization }) | null;
  readonly correlationId: string;
  /** Set ONLY for machine-credential (public-API) calls (feature 019). */
  readonly machine?: MachinePrincipal;
}

/** Request augmented by AuthGuard / PermissionsGuard. */
export interface ActorRequest extends Request {
  actor?: RequestActor;
  /** Set by PermissionsGuard for @OrgScoped routes; feeds TenantPrismaService. */
  organizationId?: string;
}
