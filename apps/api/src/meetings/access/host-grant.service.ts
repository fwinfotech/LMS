import { HttpStatus, Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { MeetingHostGrant, PrismaClient } from '@repo/database';
import { Prisma } from '@repo/database';
import { AuditRecorder } from '../../audit/audit-recorder.service.js';
import {
  MeetingAccessEvents,
  type MeetingAccessActor,
} from '../../audit/meeting-access-events.js';
import { AppException } from '../../common/app.exception.js';
import { PRISMA } from '../../database/database.module.js';
import { TokenService } from '../../auth/token.service.js';
import {
  HostRoleRegistry,
  type HostRolePort,
  type HostRoleQuery,
} from '../../media/host-role.port.js';
import {
  HOST_ROLE_EFFECT_PORT,
  type HostRoleEffectPort,
} from './host-role-effect.port.js';

/** The connected primary host's resolved context (from the @Public session token). */
export interface HostGrantPrincipal {
  readonly organizationId: string;
  readonly meetingId: string;
  readonly occurrenceId: string | null;
  /** The acting identity's resolvedIdentityKey ('acct:<id>' | 'guest:<id>'). */
  readonly resolvedIdentityKey: string;
  readonly accountId: string | null;
  readonly auditActor: MeetingAccessActor;
  /** The link/host token said this principal is the (link) host (the 002 host token). */
  readonly isLinkHost: boolean;
}

/** A grantee — exactly one of an account or a guest identity key. */
export interface GranteeRef {
  readonly resolvedIdentityKey: string;
  readonly accountId: string | null;
  readonly guestIdentityKey: string | null;
}

/**
 * Feature 028 (T08) — the in-call HOST-GRANT service (US4). Promotes a participant
 * to co-host (append-only CO_HOST grant) or transfers primary host (PRIMARY_TRANSFER
 * supersedes the prior live transfer/initial host). Authorized to the CURRENT primary
 * host (the link host OR the live holder of a PRIMARY_TRANSFER grant); a non-host
 * attempt is refused 403 HOST_ROLE_DENIED (recorded). The grant ledger is APPEND-ONLY
 * (the DB trigger refuses any UPDATE except the exactly-once supersession stamp); a
 * re-transfer of an already-superseded grant is a 409 HOST_GRANT_CONFLICT.
 *
 * IS ALSO the real {@link HostRolePort} adapter: media role resolution consults
 * `resolvesToHost` (a live CO_HOST or PRIMARY_TRANSFER grant → HOST) through the
 * HOST_ROLE_PORT seam (no meetings↔media import cycle). Uses the RAW PrismaClient
 * scoped by the principal's token `org` claim on the @Public path (the 004/005/027
 * media split — a guest has no @OrgScoped member request).
 */
@Injectable()
export class HostGrantService implements HostRolePort, OnModuleInit {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
    private readonly tokens: TokenService,
    @Inject(HOST_ROLE_EFFECT_PORT)
    private readonly effect: HostRoleEffectPort,
    private readonly hostRoleRegistry: HostRoleRegistry,
  ) {}

  /**
   * Feature 028 — self-register as the REAL host-role delegate in the @Global broker
   * (the IntegrationEventBus precedent). Until this runs the broker returns false (media
   * resolves roles standalone); thereafter `resolvesToHost` reads the MeetingHostGrant
   * ledger. No meetings↔media module import is required (the registry is @Global).
   */
  onModuleInit(): void {
    this.hostRoleRegistry.register(this);
  }

  // --- HostRolePort (the media role-resolution read-model) -----------------

  /** A live CO_HOST or PRIMARY_TRANSFER grant for this identity → HOST (FR-006). */
  async resolvesToHost(query: HostRoleQuery): Promise<boolean> {
    const grant = await this.prisma.meetingHostGrant.findFirst({
      where: {
        organizationId: query.organizationId,
        meetingId: query.meetingId,
        granteeResolvedIdentityKey: query.resolvedIdentityKey,
        supersededAt: null,
      },
      orderBy: { createdAt: 'desc' },
    });
    return grant !== null;
  }

  // --- US4: promote co-host / transfer primary host ------------------------

  /** Promote a participant to co-host (append-only CO_HOST grant). */
  async promoteCoHost(
    principal: HostGrantPrincipal,
    grantee: GranteeRef,
    correlationId: string,
  ): Promise<MeetingHostGrant> {
    await this.requirePrimaryHost(principal, 'promote_cohost', correlationId);
    const grant = await this.appendGrant(principal, grantee, 'CO_HOST', null, correlationId);
    await this.effect.applyHostRole({
      organizationId: principal.organizationId,
      meetingId: principal.meetingId,
      occurrenceId: principal.occurrenceId,
      resolvedIdentityKey: grantee.resolvedIdentityKey,
      demotedResolvedIdentityKey: null,
    });
    await this.audit.record(
      MeetingAccessEvents.hostGrantPromoted({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        grantId: grant.id,
        meetingId: principal.meetingId,
        correlationId,
      }),
    );
    return grant;
  }

  /**
   * Transfer primary host to a new grantee (PRIMARY_TRANSFER). The current primary
   * host's live PRIMARY_TRANSFER grant (if any) is superseded in the same transaction;
   * if the acting host holds an ALREADY-superseded grant the transfer is a 409 conflict.
   */
  async transferPrimary(
    principal: HostGrantPrincipal,
    grantee: GranteeRef,
    correlationId: string,
  ): Promise<MeetingHostGrant> {
    await this.requirePrimaryHost(principal, 'transfer_primary', correlationId);

    // The live PRIMARY_TRANSFER grant currently held by the acting principal (if any).
    const priorTransfer = await this.prisma.meetingHostGrant.findFirst({
      where: {
        organizationId: principal.organizationId,
        meetingId: principal.meetingId,
        grantType: 'PRIMARY_TRANSFER',
        granteeResolvedIdentityKey: principal.resolvedIdentityKey,
        supersededAt: null,
      },
      orderBy: { createdAt: 'desc' },
    });

    const grant = await this.prisma.$transaction(async (tx) => {
      const created = await tx.meetingHostGrant.create({
        data: {
          organizationId: principal.organizationId,
          meetingId: principal.meetingId,
          occurrenceId: principal.occurrenceId,
          granteeAccountId: grantee.accountId,
          granteeGuestIdentityKey: grantee.guestIdentityKey,
          granteeResolvedIdentityKey: grantee.resolvedIdentityKey,
          grantType: 'PRIMARY_TRANSFER',
          grantedByAccountId: principal.accountId ?? '',
          correlationId,
        },
      });
      if (priorTransfer !== null) {
        // Supersede the acting host's prior PRIMARY_TRANSFER (the exactly-once stamp).
        const superseded = await tx.meetingHostGrant.updateMany({
          where: { id: priorTransfer.id, supersededAt: null },
          data: { supersededAt: new Date(), supersededByGrantId: created.id },
        });
        if (superseded.count !== 1) {
          // Lost the race — the prior grant was already superseded → conflict.
          throw new AppException(
            HttpStatus.CONFLICT,
            'HOST_GRANT_CONFLICT',
            'The host grant was already superseded',
          );
        }
      }
      return created;
    });

    await this.effect.applyHostRole({
      organizationId: principal.organizationId,
      meetingId: principal.meetingId,
      occurrenceId: principal.occurrenceId,
      resolvedIdentityKey: grantee.resolvedIdentityKey,
      demotedResolvedIdentityKey: principal.resolvedIdentityKey,
    });
    await this.audit.record(
      MeetingAccessEvents.hostGrantTransferred({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        grantId: grant.id,
        meetingId: principal.meetingId,
        supersededGrantId: priorTransfer?.id ?? null,
        correlationId,
      }),
    );
    return grant;
  }

  // --- internals -----------------------------------------------------------

  /** Append a non-superseding grant (CO_HOST). */
  private async appendGrant(
    principal: HostGrantPrincipal,
    grantee: GranteeRef,
    grantType: 'CO_HOST' | 'PRIMARY_TRANSFER',
    supersedeGrantId: string | null,
    correlationId: string,
  ): Promise<MeetingHostGrant> {
    void supersedeGrantId;
    return this.prisma.meetingHostGrant.create({
      data: {
        organizationId: principal.organizationId,
        meetingId: principal.meetingId,
        occurrenceId: principal.occurrenceId,
        granteeAccountId: grantee.accountId,
        granteeGuestIdentityKey: grantee.guestIdentityKey,
        granteeResolvedIdentityKey: grantee.resolvedIdentityKey,
        grantType,
        grantedByAccountId: principal.accountId ?? '',
        correlationId,
      },
    });
  }

  /**
   * The acting principal MUST be the current primary host (default-deny, FR-005): the
   * 002 link host, OR the live holder of a PRIMARY_TRANSFER grant. A co-host (CO_HOST
   * grantee) is NOT a primary host and cannot promote/transfer. A non-host is refused
   * 403 HOST_ROLE_DENIED (recorded).
   */
  private async requirePrimaryHost(
    principal: HostGrantPrincipal,
    attempted: string,
    correlationId: string,
  ): Promise<void> {
    if (principal.isLinkHost && !(await this.linkHostWasSuperseded(principal))) {
      return;
    }
    const holdsTransfer = await this.prisma.meetingHostGrant.findFirst({
      where: {
        organizationId: principal.organizationId,
        meetingId: principal.meetingId,
        grantType: 'PRIMARY_TRANSFER',
        granteeResolvedIdentityKey: principal.resolvedIdentityKey,
        supersededAt: null,
      },
    });
    if (holdsTransfer !== null) return;

    await this.audit.record(
      MeetingAccessEvents.hostGrantDenied({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        meetingId: principal.meetingId,
        attempted,
        correlationId,
      }),
    );
    throw new AppException(
      HttpStatus.FORBIDDEN,
      'HOST_ROLE_DENIED',
      'Only the current primary host may promote or transfer host authority',
    );
  }

  /**
   * The original link host loses primary host once ANY PRIMARY_TRANSFER grant is live
   * for this meeting whose grantee is NOT the link host themselves — i.e. the role has
   * been transferred away. (A transfer back to the link host is represented by a live
   * grant whose grantee IS them, which does not strip their authority.)
   */
  private async linkHostWasSuperseded(
    principal: HostGrantPrincipal,
  ): Promise<boolean> {
    const liveTransfer = await this.prisma.meetingHostGrant.findFirst({
      where: {
        organizationId: principal.organizationId,
        meetingId: principal.meetingId,
        grantType: 'PRIMARY_TRANSFER',
        supersededAt: null,
        NOT: { granteeResolvedIdentityKey: principal.resolvedIdentityKey },
      },
      orderBy: { createdAt: 'desc' },
    });
    return liveTransfer !== null;
  }

  /** P2002 helper for the (rare) concurrent identical grant insert. */
  isUniqueViolation(err: unknown): boolean {
    return (
      err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'
    );
  }

  // --- @Public principal/grantee resolution (RAW prisma scoped by token org claim) ---

  /**
   * Resolve a `meeting_host` (or `guest_session`) session token to the acting principal
   * for the @Public in-call host-grant surface (R6). Scopes by the token's `org` claim
   * via the RAW PrismaClient (a guest/host token carries no @OrgScoped member request —
   * the 004/005/027 media split). A host token → isLinkHost true.
   */
  async resolvePrincipal(
    token: string,
    meetingId: string,
  ): Promise<HostGrantPrincipal> {
    const host = await this.tokens.verifyMeetingJoinToken(token, 'HOST');
    if (host !== null) {
      const meeting = await this.prisma.meeting.findUnique({ where: { id: host.mid } });
      if (meeting === null || meeting.organizationId !== host.org) throw invalidToken();
      if (meeting.id !== meetingId) throw notFound();
      return {
        organizationId: host.org,
        meetingId: meeting.id,
        occurrenceId: host.oid ?? null,
        resolvedIdentityKey: `acct:${meeting.hostAccountId}`,
        accountId: meeting.hostAccountId,
        auditActor: { actorType: 'ACCOUNT', actorAccountId: meeting.hostAccountId },
        isLinkHost: true,
      };
    }

    const guest = await this.tokens.verifyGuestSessionToken(token);
    if (guest !== null) {
      const identity = await this.prisma.guestIdentity.findUnique({
        where: { id: guest.sub },
      });
      if (identity === null || identity.organizationId !== guest.org) throw invalidToken();
      const mid = await this.meetingIdFromRef(guest.org, guest.meetingRef);
      if (mid !== meetingId) throw notFound();
      return {
        organizationId: guest.org,
        meetingId: mid,
        occurrenceId: occurrenceRefOrNull(guest.meetingRef, mid),
        resolvedIdentityKey: `guest:${identity.id}`,
        accountId: null,
        auditActor: { actorType: 'GUEST', actorGuestId: identity.id },
        isLinkHost: false,
      };
    }

    throw invalidToken();
  }

  /**
   * Resolve a grantee resolvedIdentityKey ('acct:<id>' | 'guest:<id>') to a GranteeRef.
   * The grantee MUST be a live participant of this meeting's session (else NOT_FOUND) so
   * host authority cannot be granted to an absent/foreign identity.
   */
  async resolveGrantee(
    organizationId: string,
    meetingId: string,
    granteeResolvedIdentityKey: string,
  ): Promise<GranteeRef> {
    const session = await this.prisma.mediaSession.findFirst({
      where: { organizationId, meetingId },
      orderBy: { startedAt: 'desc' },
    });
    if (session === null) throw notFound();
    const participant = await this.prisma.participantMediaState.findUnique({
      where: {
        mediaSessionId_resolvedIdentityKey: {
          mediaSessionId: session.id,
          resolvedIdentityKey: granteeResolvedIdentityKey,
        },
      },
    });
    if (participant === null) throw notFound();
    return {
      resolvedIdentityKey: granteeResolvedIdentityKey,
      accountId: participant.accountId,
      guestIdentityKey: participant.accountId === null ? granteeResolvedIdentityKey : null,
    };
  }

  private async meetingIdFromRef(
    organizationId: string,
    meetingRef: string,
  ): Promise<string> {
    const meeting = await this.prisma.meeting.findFirst({
      where: { id: meetingRef, organizationId },
      select: { id: true },
    });
    if (meeting !== null) return meeting.id;
    const occurrence = await this.prisma.meetingOccurrence.findFirst({
      where: { id: meetingRef, organizationId },
      select: { meetingId: true },
    });
    if (occurrence !== null) return occurrence.meetingId;
    throw invalidToken();
  }
}

function invalidToken(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'INVALID_TOKEN',
    'The session token is not valid',
  );
}

function notFound(): AppException {
  return new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
}

function occurrenceRefOrNull(meetingRef: string, meetingId: string): string | null {
  return meetingRef !== meetingId ? meetingRef : null;
}
