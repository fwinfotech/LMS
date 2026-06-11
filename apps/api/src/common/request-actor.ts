import type { Account, Membership, Organization } from '@repo/database';
import type { Request } from 'express';

/**
 * The authenticated principal resolved by the guard chain — loaded fresh
 * from Postgres on EVERY request (DB-authoritative; what makes FR-011/FR-016
 * revocation/role changes effective immediately, research R7).
 */
export interface RequestActor {
  readonly accountId: string;
  readonly sessionId: string;
  readonly account: Account;
  /** The single ACTIVE membership (MVP single-org rule) or null. */
  readonly membership: (Membership & { organization: Organization }) | null;
  readonly correlationId: string;
}

/** Request augmented by AuthGuard / PermissionsGuard. */
export interface ActorRequest extends Request {
  actor?: RequestActor;
  /** Set by PermissionsGuard for @OrgScoped routes; feeds TenantPrismaService. */
  organizationId?: string;
}
