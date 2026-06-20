import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { JoinLink, MeetingInvitee, Prisma, TenantClient } from '@repo/database';
import { Prisma as PrismaNS } from '@repo/database';
import { AuditRecorder } from '../../audit/audit-recorder.service.js';
import { MeetingAccessEvents } from '../../audit/meeting-access-events.js';
import { AppException } from '../../common/app.exception.js';
import { PRISMA } from '../../database/database.module.js';
import type { PrismaClient } from '@repo/database';
import { JoinLinksService } from '../join-links.service.js';
import type { AccessActor } from './passcode.service.js';

/**
 * Feature 028 (T07) — the per-invitee LINK BINDING service (US2). `createBinding`
 * (admin plane — @RequirePermission('meeting:update')) creates a MeetingInvitee AND
 * a bound HOST/PARTICIPANT JoinLink via JoinLinksService.issue, stamping the link's
 * `boundInviteeId` (+ the invitee's `boundJoinLinkId`) + an optional passcode hash.
 * The single-identity ENFORCEMENT gate (first-redeemer compare-and-set; a 2nd distinct
 * identity → 403 LINK_BINDING_VIOLATION) lives on JoinLinksService.enforceBinding (the
 * single re-check point, called at redemption from the join controller).
 */
@Injectable()
export class InviteeBindingService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly joinLinks: JoinLinksService,
    private readonly audit: AuditRecorder,
  ) {}

  /**
   * Create an invitee + a bound join link (one transaction). The returned `url` is the
   * raw shareable link — shown ONCE to the issuer. `passcodeHash` (when supplied)
   * additionally stamps the per-meeting passcode gate onto the link.
   */
  async createBinding(
    tenant: TenantClient,
    actor: AccessActor,
    params: {
      meetingId: string;
      occurrenceId: string | null;
      label: string;
      role: 'HOST' | 'PARTICIPANT';
      passcodeHash: string | null;
      reproofRequired: boolean;
    },
    correlationId: string,
  ): Promise<{ invitee: MeetingInvitee; link: JoinLink; url: string }> {
    const meeting = await this.requireMeeting(tenant, actor, params.meetingId);
    const occurrence =
      params.occurrenceId !== null
        ? await tenant.meetingOccurrence.findFirst({
            where: { id: params.occurrenceId, meetingId: params.meetingId },
          })
        : null;
    if (params.occurrenceId !== null && occurrence === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
    }

    // The label is meeting-unique (@@unique([meetingId, label])).
    let invitee: MeetingInvitee;
    try {
      invitee = await tenant.meetingInvitee.create({
        data: {
          organizationId: actor.organizationId,
          meetingId: params.meetingId,
          occurrenceId: params.occurrenceId,
          label: params.label,
          createdByAccountId: actor.accountId,
        },
      });
    } catch (err) {
      if (
        err instanceof PrismaNS.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new AppException(
          HttpStatus.CONFLICT,
          'INVITEE_LABEL_TAKEN',
          'An invitee with this label already exists for the meeting',
        );
      }
      throw err;
    }

    // Issue the bound link through the existing 002 seam, then stamp the binding.
    const issued = await this.joinLinks.issue(this.prisma, {
      organizationId: actor.organizationId,
      meeting,
      occurrence,
      role: params.role,
      createdByAccountId: actor.accountId,
    });
    const link = await this.prisma.joinLink.update({
      where: { id: issued.link.id },
      data: {
        boundInviteeId: invitee.id,
        reproofRequired: params.reproofRequired,
        ...(params.passcodeHash !== null ? { passcodeHash: params.passcodeHash } : {}),
      },
    });
    const updatedInvitee = await tenant.meetingInvitee.update({
      where: { id: invitee.id },
      data: { boundJoinLinkId: link.id },
    });

    await this.audit.record(
      MeetingAccessEvents.bindingCreated({
        organizationId: actor.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        inviteeId: invitee.id,
        joinLinkId: link.id,
        meetingId: params.meetingId,
        correlationId,
      }),
    );

    return { invitee: updatedInvitee, link, url: issued.url };
  }

  /** Revoke an invitee binding — closes it for new redemptions (idempotent). */
  async revoke(
    tenant: TenantClient,
    actor: AccessActor,
    inviteeId: string,
  ): Promise<MeetingInvitee> {
    const existing = await tenant.meetingInvitee.findFirst({
      where: { id: inviteeId },
    });
    if (existing === null) {
      throw notFoundInvitee();
    }
    // HOST own-scope: the invitee's meeting must be hosted by the actor (else 404, the
    // owner/admin path skips this). MeetingInvitee has no Meeting relation, so resolve it
    // through a tenant-scoped meeting lookup (the foreign org is already unreachable).
    if (actor.hostScopeAccountId !== null) {
      const meeting = await tenant.meeting.findFirst({
        where: { id: existing.meetingId, hostAccountId: actor.hostScopeAccountId },
      });
      if (meeting === null) throw notFoundInvitee();
    }
    if (existing.revokedAt !== null) return existing; // idempotent
    return tenant.meetingInvitee.update({
      where: { id: existing.id },
      data: { revokedAt: new Date() },
    });
  }

  private async requireMeeting(
    tenant: TenantClient,
    actor: AccessActor,
    meetingId: string,
  ) {
    const where: Prisma.MeetingWhereInput =
      actor.hostScopeAccountId !== null
        ? { id: meetingId, hostAccountId: actor.hostScopeAccountId }
        : { id: meetingId };
    const meeting = await tenant.meeting.findFirst({ where });
    if (meeting === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
    }
    return meeting;
  }
}

function notFoundInvitee(): AppException {
  return new AppException(
    HttpStatus.NOT_FOUND,
    'MEETING_INVITEE_NOT_FOUND',
    'Invitee not found',
  );
}
