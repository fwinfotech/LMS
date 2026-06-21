import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { Invitation, Organization, PrismaClient } from '@repo/database';
import type { OrgRole } from '@repo/shared';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { IdentityEvents } from '../audit/identity-access-events.js';
import { hashToken } from '../auth/session.service.js';
import { AppException } from '../common/app.exception.js';
import { CurrentActor } from '../common/decorators/current-actor.decorator.js';
import { Public } from '../common/decorators/public.decorator.js';
import { SelfService } from '../common/decorators/self-service.decorator.js';
import { toMembershipView } from '../common/dto/views.dto.js';
import type { RequestActor } from '../common/request-actor.js';
import { PRISMA } from '../database/database.module.js';
import { DomainRestrictionService } from '../organizations/domain-restriction.service.js';
import {
  AcceptInvitationResponseDto,
  InvitationPreviewResponseDto,
} from './dto/invitations.dto.js';

type InvitationWithOrg = Invitation & { organization: Organization };

/**
 * T036/T083 — public preview + acceptance (contracts/invitations.md).
 * Acceptance re-validates EVERYTHING in one transaction (FR-022): status,
 * expiry instant (use-time authoritative — research R12), email match,
 * verified email, domain restriction re-check (US5-AS3), single-active-org.
 * Every refusal emits `invitation.acceptance_refused` with the reason (FR-023).
 */
@ApiTags('invitations')
@Controller('invitations')
export class InvitationAcceptanceController {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
    private readonly domains: DomainRestrictionService,
  ) {}

  private async findByToken(token: string): Promise<InvitationWithOrg> {
    const invitation = await this.prisma.invitation.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { organization: true },
    });
    if (invitation === null) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'NOT_FOUND',
        'Invitation not found',
      );
    }
    return invitation;
  }

  /** Marks an overdue PENDING row EXPIRED at rest (use-time authoritative). */
  private async reflectExpiry(
    invitation: InvitationWithOrg,
    correlationId: string,
  ): Promise<InvitationWithOrg> {
    if (
      invitation.status !== 'PENDING' ||
      invitation.expiresAt > new Date()
    ) {
      return invitation;
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.invitation.updateMany({
        where: { id: invitation.id, status: 'PENDING' },
        data: { status: 'EXPIRED', statusChangedAt: new Date() },
      });
      if (result.count === 1) {
        await this.audit.record(
          IdentityEvents.invitationExpired({
            organizationId: invitation.organizationId,
            invitationId: invitation.id,
            correlationId,
          }),
          tx,
        );
      }
      return { ...invitation, status: 'EXPIRED' as const };
    });
    return updated;
  }

  private terminalStatusException(invitation: Invitation): AppException {
    switch (invitation.status) {
      case 'EXPIRED':
        return new AppException(
          HttpStatus.CONFLICT,
          'INVITATION_EXPIRED',
          'This invitation has expired',
        );
      case 'REVOKED':
        return new AppException(
          HttpStatus.CONFLICT,
          'INVITATION_REVOKED',
          'This invitation was revoked',
        );
      default:
        return new AppException(
          HttpStatus.CONFLICT,
          'INVITATION_NOT_PENDING',
          'This invitation is no longer open',
          { details: { status: invitation.status } },
        );
    }
  }

  @Public()
  @Get(':token')
  @ApiParam({ name: 'token', type: 'string' })
  @ApiOperation({ summary: 'Preview an invitation for the acceptance page (safe for unauthenticated viewers)' })
  @ApiOkResponse({ type: InvitationPreviewResponseDto })
  async preview(
    @Param('token') token: string,
  ): Promise<InvitationPreviewResponseDto> {
    let invitation = await this.findByToken(token);
    invitation = await this.reflectExpiry(invitation, '');
    if (invitation.status !== 'PENDING') {
      throw this.terminalStatusException(invitation);
    }
    return {
      organizationName: invitation.organization.name,
      role: invitation.role as OrgRole,
      email: invitation.email,
      status: 'PENDING',
      expiresAt: invitation.expiresAt.toISOString(),
    };
  }

  @SelfService()
  @Post(':token/accept')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'token', type: 'string' })
  @ApiOperation({
    summary:
      'Accept an invitation — single transaction re-validating status/expiry/email/verification/domain/single-org (FR-022)',
  })
  @ApiOkResponse({ type: AcceptInvitationResponseDto })
  async accept(
    @CurrentActor() actor: RequestActor,
    @Param('token') token: string,
  ): Promise<AcceptInvitationResponseDto> {
    let invitation = await this.findByToken(token);
    invitation = await this.reflectExpiry(invitation, actor.correlationId);

    const refuse = async (
      reason: string,
      exception: AppException,
    ): Promise<never> => {
      await this.audit.record(
        IdentityEvents.invitationAcceptanceRefused({
          organizationId: invitation.organizationId,
          invitationId: invitation.id,
          reason,
          actorAccountId: actor.accountId,
          correlationId: actor.correlationId,
        }),
      );
      throw exception;
    };

    try {
      const membership = await this.prisma.$transaction(async (tx) => {
        // Re-validate at the acceptance instant, inside the transaction.
        const current = await tx.invitation.findUniqueOrThrow({
          where: { id: invitation.id },
        });
        if (current.status !== 'PENDING') {
          throw this.terminalStatusException(current);
        }
        if (current.expiresAt <= new Date()) {
          throw new AppException(
            HttpStatus.CONFLICT,
            'INVITATION_EXPIRED',
            'This invitation has expired',
          );
        }
        // Invites bind to the ADDRESS, not the account (spec edge case).
        if (actor.account.email !== current.email) {
          throw new AppException(
            HttpStatus.FORBIDDEN,
            'INVITATION_EMAIL_MISMATCH',
            'Sign in with the invited email address to accept',
          );
        }
        if (actor.account.emailVerifiedAt === null) {
          throw new AppException(
            HttpStatus.FORBIDDEN,
            'EMAIL_NOT_VERIFIED',
            'Verify your email before accepting an invitation (FR-001)',
          );
        }
        // Domain restriction re-validated at acceptance (FR-024, US5-AS3).
        const { allowed } = await this.domains.isEmailAllowed(
          tx,
          current.organizationId,
          current.email,
        );
        if (!allowed) {
          throw new AppException(
            HttpStatus.CONFLICT,
            'ORG_DOMAIN_RESTRICTED',
            'The address is outside the organization’s allowed email domains',
          );
        }
        // Single-active-org rule (FR-008/C2) — no partial membership on refusal.
        const existing = await tx.membership.findFirst({
          where: { accountId: actor.accountId, status: 'ACTIVE' },
        });
        if (existing !== null) {
          throw new AppException(
            HttpStatus.CONFLICT,
            'ALREADY_IN_ORGANIZATION',
            'Your account already belongs to an organization — leave it before accepting (C2)',
          );
        }

        const created = await tx.membership.create({
          data: {
            organizationId: current.organizationId,
            accountId: actor.accountId,
            role: current.role,
            invitationId: current.id,
          },
          include: { account: true },
        });
        await tx.invitation.update({
          where: { id: current.id },
          data: {
            status: 'ACCEPTED',
            acceptedByAccountId: actor.accountId,
            statusChangedAt: new Date(),
          },
        });
        await this.audit.record(
          IdentityEvents.invitationAccepted({
            actorAccountId: actor.accountId,
            organizationId: current.organizationId,
            invitationId: current.id,
            role: current.role,
            correlationId: actor.correlationId,
          }),
          tx,
        );
        return created;
      });

      return {
        membership: toMembershipView(membership),
        organization: {
          id: invitation.organizationId,
          name: invitation.organization.name,
        },
      };
    } catch (error) {
      if (error instanceof AppException && error.code !== 'NOT_FOUND') {
        // The mutation rolled back; record the refusal outside the failed tx.
        return refuse(error.code, error);
      }
      throw error;
    }
  }
}
