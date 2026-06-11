import { randomBytes } from 'node:crypto';
import { HttpStatus, Inject, Injectable, Scope } from '@nestjs/common';
import type { PrismaClient } from '@repo/database';
import type { OrgRole } from '@repo/shared';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { IdentityEvents } from '../audit/identity-access-events.js';
import { hashToken } from '../auth/session.service.js';
import { AppException } from '../common/app.exception.js';
import type { RequestActor } from '../common/request-actor.js';
import { buildPage, pageLimit, type Page } from '../common/pagination.js';
import { PRISMA } from '../database/database.module.js';
import { EMAIL_PORT, type EmailPort } from '../email/email.port.js';
import { DomainRestrictionService } from '../organizations/domain-restriction.service.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import {
  toInvitationView,
  type InvitationViewDto,
  type ListInvitationsQueryDto,
} from './dto/invitations.dto.js';

const PRIVILEGED_ROLES: ReadonlySet<string> = new Set(['OWNER', 'ADMIN']);

/**
 * T035/T083 — invitation lifecycle (FR-018..FR-024): creation with domain
 * restriction + supersede semantics, tenant-scoped listing, revocation.
 * Raw tokens travel only in the emailed link; SHA-256 hashes at rest (R15).
 */
@Injectable({ scope: Scope.REQUEST })
export class InvitationsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly tenantPrisma: TenantPrismaService,
    private readonly audit: AuditRecorder,
    private readonly domains: DomainRestrictionService,
    @Inject(EMAIL_PORT) private readonly email: EmailPort,
  ) {}

  async create(
    actor: RequestActor,
    inviteeEmail: string,
    role: OrgRole,
  ): Promise<{ invitation: InvitationViewDto; supersededInvitationId: string | null }> {
    const orgId = this.tenantPrisma.organizationId;
    const email = inviteeEmail.toLowerCase();

    // Owner-only privileged variant: inviting OWNER/ADMIN (FR-017).
    if (PRIVILEGED_ROLES.has(role) && actor.membership?.role !== 'OWNER') {
      await this.audit.record(
        IdentityEvents.accessDenied({
          actorAccountId: actor.accountId,
          organizationId: orgId,
          attempted: 'invitation:create:privileged',
          reason: 'admin_inviting_privileged_role',
          correlationId: actor.correlationId,
        }),
      );
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'PERMISSION_DENIED',
        'Only Owners may invite Owner/Admin members (FR-017)',
      );
    }

    // Domain restriction at creation (FR-024) — rejected attempts audited.
    const { allowed, domains } = await this.domains.isEmailAllowed(
      this.tenantPrisma.tenant,
      orgId,
      email,
    );
    if (!allowed) {
      await this.audit.record(
        IdentityEvents.invitationRejectedDomain({
          actorAccountId: actor.accountId,
          organizationId: orgId,
          email,
          allowedDomains: domains,
          correlationId: actor.correlationId,
        }),
      );
      throw new AppException(
        HttpStatus.CONFLICT,
        'ORG_DOMAIN_RESTRICTED',
        'The address is outside the organization’s allowed email domains (FR-024)',
        { details: { allowedDomains: domains } },
      );
    }

    // Address already belongs to an ACTIVE member of this org.
    const existingMember = await this.tenantPrisma.tenant.membership.findFirst({
      where: { status: 'ACTIVE', account: { email } },
    });
    if (existingMember !== null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'ALREADY_IN_ORGANIZATION',
        'The address already belongs to an active member of this organization',
        { details: { target: 'invitee' } },
      );
    }

    const org = await this.prisma.organization.findUniqueOrThrow({
      where: { id: orgId },
    });
    const rawToken = randomBytes(32).toString('base64url');
    const expiresAt = new Date(
      Date.now() + org.invitationValidityDays * 86_400_000,
    );

    const { created, superseded } = await this.prisma.$transaction(
      async (tx) => {
        // FR-021 — supersede the prior live invite (one PENDING per address
        // per org; the partial unique index is the last line of defense).
        const prior = await tx.invitation.findFirst({
          where: { organizationId: orgId, email, status: 'PENDING' },
        });
        if (prior !== null) {
          await tx.invitation.update({
            where: { id: prior.id },
            data: { status: 'SUPERSEDED', statusChangedAt: new Date() },
          });
        }
        const row = await tx.invitation.create({
          data: {
            organizationId: orgId,
            email,
            role,
            tokenHash: hashToken(rawToken),
            invitedByAccountId: actor.accountId,
            expiresAt,
          },
          include: { invitedBy: true },
        });
        if (prior !== null) {
          await tx.invitation.update({
            where: { id: prior.id },
            data: { supersededById: row.id },
          });
          await this.audit.record(
            IdentityEvents.invitationSuperseded({
              actorAccountId: actor.accountId,
              organizationId: orgId,
              invitationId: prior.id,
              supersededById: row.id,
              email,
              correlationId: actor.correlationId,
            }),
            tx,
          );
        }
        await this.audit.record(
          IdentityEvents.invitationCreated({
            actorAccountId: actor.accountId,
            organizationId: orgId,
            invitationId: row.id,
            email,
            role,
            expiresAt,
            correlationId: actor.correlationId,
          }),
          tx,
        );
        return { created: row, superseded: prior };
      },
    );

    void this.email.sendInvitation(email, {
      organizationName: org.name,
      role,
      token: rawToken,
      expiresAt: expiresAt.toISOString(),
    });

    return {
      invitation: toInvitationView(created),
      supersededInvitationId: superseded?.id ?? null,
    };
  }

  async list(query: ListInvitationsQueryDto): Promise<Page<InvitationViewDto>> {
    const limit = pageLimit(query.limit);
    const rows = await this.tenantPrisma.tenant.invitation.findMany({
      where: {
        ...(query.status !== undefined ? { status: query.status } : {}),
        ...(query.email !== undefined
          ? { email: query.email.toLowerCase() }
          : {}),
      },
      include: { invitedBy: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor !== undefined
        ? { cursor: { id: query.cursor }, skip: 1 }
        : {}),
    });
    return buildPage(rows, limit, toInvitationView);
  }

  async revoke(actor: RequestActor, invitationId: string): Promise<void> {
    const orgId = this.tenantPrisma.organizationId;
    const invitation = await this.tenantPrisma.tenant.invitation.findUnique({
      where: { id: invitationId },
    });
    if (invitation === null) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'NOT_FOUND',
        'Resource not found',
      );
    }
    if (invitation.status !== 'PENDING') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'INVITATION_NOT_PENDING',
        'Only pending invitations can be revoked (Article XII)',
        { details: { status: invitation.status } },
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.invitation.update({
        where: { id: invitation.id },
        data: { status: 'REVOKED', statusChangedAt: new Date() },
      });
      await this.audit.record(
        IdentityEvents.invitationRevoked({
          actorAccountId: actor.accountId,
          organizationId: orgId,
          invitationId: invitation.id,
          email: invitation.email,
          role: invitation.role,
          correlationId: actor.correlationId,
        }),
        tx,
      );
    });
  }
}
