import { HttpStatus, Inject, Injectable, Scope } from '@nestjs/common';
import type { PrismaClient } from '@repo/database';
import { Prisma } from '@repo/database';
import type { OrgRole } from '@repo/shared';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { IdentityEvents } from '../audit/identity-access-events.js';
import {
  AuthService,
  PASSWORD_RESET_TTL_MS,
} from '../auth/auth.service.js';
import { SessionService } from '../auth/session.service.js';
import { AppException } from '../common/app.exception.js';
import {
  toMembershipView,
  type MembershipViewDto,
} from '../common/dto/views.dto.js';
import type { RequestActor } from '../common/request-actor.js';
import { buildPage, pageLimit, type Page } from '../common/pagination.js';
import { PRISMA } from '../database/database.module.js';
import { EMAIL_PORT, type EmailPort } from '../email/email.port.js';
import { RecoveryCodesService } from '../mfa/recovery-codes.service.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import type { ListMembersQueryDto } from './dto/memberships.dto.js';

const PRIVILEGED_ROLES: ReadonlySet<string> = new Set(['OWNER', 'ADMIN']);

/**
 * T054–T056/T075/T091 — membership directory & lifecycle: role changes with
 * last-Owner protection (FR-009), immediate revocation incl. session
 * termination (FR-011), self-exit, member MFA reset (FR-032) and forced
 * password reset. Admin actors may not touch privileged (Owner/Admin)
 * members — those paths require the Owner-only privileged permissions.
 */
@Injectable({ scope: Scope.REQUEST })
export class MembershipsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly tenantPrisma: TenantPrismaService,
    private readonly audit: AuditRecorder,
    private readonly sessions: SessionService,
    private readonly recoveryCodes: RecoveryCodesService,
    private readonly auth: AuthService,
    @Inject(EMAIL_PORT) private readonly email: EmailPort,
  ) {}

  // --- directory (T054) -------------------------------------------------------

  async list(query: ListMembersQueryDto): Promise<Page<MembershipViewDto>> {
    const limit = pageLimit(query.limit);
    const rows = await this.tenantPrisma.tenant.membership.findMany({
      where: query.status !== undefined ? { status: query.status } : {},
      include: { account: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor !== undefined
        ? { cursor: { id: query.cursor }, skip: 1 }
        : {}),
    });
    return buildPage(rows, limit, toMembershipView);
  }

  // --- shared helpers -----------------------------------------------------------

  private notFound(): AppException {
    return new AppException(
      HttpStatus.NOT_FOUND,
      'NOT_FOUND',
      'Resource not found',
    );
  }

  private async denyPrivilegedTarget(
    actor: RequestActor,
    attempted: string,
    reason: string,
  ): Promise<never> {
    await this.audit.record(
      IdentityEvents.accessDenied({
        actorAccountId: actor.accountId,
        organizationId: this.tenantPrisma.organizationId,
        attempted,
        reason,
        correlationId: actor.correlationId,
      }),
    );
    throw new AppException(
      HttpStatus.FORBIDDEN,
      'PERMISSION_DENIED',
      'Only Owners may manage Owner/Admin members (FR-017)',
    );
  }

  /** Loads an ACTIVE membership in this org or 404s (cross-tenant invisible). */
  private async loadTarget(membershipId: string) {
    const membership = await this.tenantPrisma.tenant.membership.findUnique({
      where: { id: membershipId },
      include: { account: true },
    });
    if (membership === null) throw this.notFound();
    return membership;
  }

  /**
   * FR-009 — counts remaining ACTIVE Owners with the rows locked
   * (`FOR UPDATE`) so concurrent demotions cannot race past the invariant.
   */
  private async assertNotLastOwner(
    tx: Prisma.TransactionClient,
    organizationId: string,
    excludingMembershipId: string,
  ): Promise<void> {
    const owners = await tx.$queryRaw<{ id: string }[]>(
      Prisma.sql`SELECT "id" FROM "Membership"
        WHERE "organizationId" = ${organizationId}
          AND "role" = 'OWNER' AND "status" = 'ACTIVE'
        FOR UPDATE`,
    );
    if (owners.every((row) => row.id === excludingMembershipId)) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'LAST_OWNER',
        'Every organization must keep at least one Owner (FR-009)',
      );
    }
  }

  // --- role change (T055) ----------------------------------------------------------

  async changeRole(
    actor: RequestActor,
    membershipId: string,
    newRole: OrgRole,
  ): Promise<MembershipViewDto> {
    const orgId = this.tenantPrisma.organizationId;
    const target = await this.loadTarget(membershipId);

    if (target.status !== 'ACTIVE') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'NOT_IN_ORGANIZATION',
        'Membership is not active',
      );
    }

    const touchesPrivileged =
      PRIVILEGED_ROLES.has(target.role) || PRIVILEGED_ROLES.has(newRole);
    const actorRole = actor.membership?.role;
    if (touchesPrivileged && actorRole !== 'OWNER') {
      await this.denyPrivilegedTarget(
        actor,
        'member:role:update:privileged',
        'admin_touching_privileged_member',
      );
    }
    // Self-escalation guard (spec self-targeting edge case).
    if (
      target.accountId === actor.accountId &&
      PRIVILEGED_ROLES.has(newRole) &&
      !PRIVILEGED_ROLES.has(target.role)
    ) {
      await this.denyPrivilegedTarget(
        actor,
        'member:role:update',
        'self_escalation',
      );
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      if (target.role === 'OWNER' && newRole !== 'OWNER') {
        await this.assertNotLastOwner(tx, orgId, target.id);
      }
      // Last-write-wins concurrency: both changes are audited (spec edge case).
      const row = await tx.membership.update({
        where: { id: target.id },
        data: { role: newRole },
        include: { account: true },
      });
      await this.audit.record(
        IdentityEvents.membershipRoleChanged({
          actorAccountId: actor.accountId,
          organizationId: orgId,
          membershipId: target.id,
          targetAccountId: target.accountId,
          oldRole: target.role,
          newRole,
          correlationId: actor.correlationId,
        }),
        tx,
      );
      return row;
    });

    // Immediate effect (FR-016) is structural: the guard re-reads the role
    // from Postgres on the target's next request.
    return toMembershipView(updated);
  }

  // --- revocation (T056) -------------------------------------------------------------

  async revoke(actor: RequestActor, membershipId: string): Promise<void> {
    const orgId = this.tenantPrisma.organizationId;
    const target = await this.loadTarget(membershipId);

    if (target.status !== 'ACTIVE') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'NOT_IN_ORGANIZATION',
        'Membership is not active',
      );
    }

    const actorRole = actor.membership?.role;
    if (PRIVILEGED_ROLES.has(target.role) && actorRole !== 'OWNER') {
      await this.denyPrivilegedTarget(
        actor,
        'member:revoke:privileged',
        'admin_revoking_privileged_member',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      if (target.role === 'OWNER') {
        await this.assertNotLastOwner(tx, orgId, target.id);
      }
      await tx.membership.update({
        where: { id: target.id },
        data: { status: 'REVOKED', revokedAt: new Date() },
      });
      // FR-011 — the target's sessions terminate in the SAME transaction.
      await this.sessions.revokeAllForAccount(
        target.accountId,
        'membership_revoked',
        actor.correlationId,
        {},
        tx,
      );
      await this.audit.record(
        IdentityEvents.membershipRevoked({
          actorAccountId: actor.accountId,
          organizationId: orgId,
          membershipId: target.id,
          targetAccountId: target.accountId,
          roleHeld: target.role,
          correlationId: actor.correlationId,
        }),
        tx,
      );
    });
  }

  // --- self-exit (T056) ------------------------------------------------------------

  async leave(actor: RequestActor): Promise<void> {
    const orgId = this.tenantPrisma.organizationId;
    const membership = actor.membership;
    if (membership === null || membership.organizationId !== orgId) {
      throw this.notFound();
    }

    await this.prisma.$transaction(async (tx) => {
      if (membership.role === 'OWNER') {
        await this.assertNotLastOwner(tx, orgId, membership.id);
      }
      await tx.membership.update({
        where: { id: membership.id },
        data: { status: 'REVOKED', revokedAt: new Date() },
      });
      await this.audit.record(
        IdentityEvents.membershipLeft({
          accountId: actor.accountId,
          organizationId: orgId,
          membershipId: membership.id,
          roleHeld: membership.role,
          correlationId: actor.correlationId,
        }),
        tx,
      );
    });
  }

  // --- member MFA reset (T075 — FR-032) -------------------------------------------------

  async resetMfa(actor: RequestActor, membershipId: string): Promise<void> {
    const orgId = this.tenantPrisma.organizationId;
    const target = await this.loadTarget(membershipId);

    const actorRole = actor.membership?.role;
    if (PRIVILEGED_ROLES.has(target.role) && actorRole !== 'OWNER') {
      await this.denyPrivilegedTarget(
        actor,
        'member:mfa:reset',
        'admin_resetting_privileged_member_mfa',
      );
    }
    if (target.account.mfaState === 'DISABLED') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'MFA_NOT_ENROLLED',
        'The member has no MFA enrollment to reset',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.account.update({
        where: { id: target.accountId },
        data: { mfaState: 'DISABLED', mfaSecretEnc: null, mfaEnabledAt: null },
      });
      await this.recoveryCodes.purge(target.accountId, tx);
      // The reset grants no access — the member must re-enroll (FR-032).
      await this.audit.record(
        IdentityEvents.mfaReset({
          actorAccountId: actor.accountId,
          targetAccountId: target.accountId,
          organizationId: orgId,
          correlationId: actor.correlationId,
        }),
        tx,
      );
    });
  }

  // --- forced password reset (T091) -----------------------------------------------------

  async forcePasswordReset(
    actor: RequestActor,
    membershipId: string,
  ): Promise<void> {
    const orgId = this.tenantPrisma.organizationId;
    const target = await this.loadTarget(membershipId);

    const actorRole = actor.membership?.role;
    if (PRIVILEGED_ROLES.has(target.role) && actorRole !== 'OWNER') {
      await this.denyPrivilegedTarget(
        actor,
        'member:password:force-reset',
        'admin_forcing_privileged_member_reset',
      );
    }

    const rawToken = await this.prisma.$transaction(async (tx) => {
      const raw = await this.auth.issueVerificationToken(
        target.accountId,
        'PASSWORD_RESET',
        PASSWORD_RESET_TTL_MS,
        {},
        tx,
      );
      await this.sessions.revokeAllForAccount(
        target.accountId,
        'admin_action',
        actor.correlationId,
        {},
        tx,
      );
      await this.audit.record(
        IdentityEvents.memberPasswordResetForced({
          actorAccountId: actor.accountId,
          organizationId: orgId,
          membershipId: target.id,
          targetAccountId: target.accountId,
          correlationId: actor.correlationId,
        }),
        tx,
      );
      return raw;
    });

    void this.email.sendPasswordReset(target.account.email, {
      token: rawToken,
    });
  }
}
