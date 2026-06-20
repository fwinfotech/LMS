import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Meeting, MeetingOccurrence, PrismaClient } from '@repo/database';
import type { Request } from 'express';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { IdentityEvents } from '../audit/identity-access-events.js';
import { MeetingAccessEvents } from '../audit/meeting-access-events.js';
import { TokenService } from '../auth/token.service.js';
import { AppException } from '../common/app.exception.js';
import { Public } from '../common/decorators/public.decorator.js';
import { CORRELATION_ID_HEADER } from '../correlation-id.middleware.js';
import { PRISMA } from '../database/database.module.js';
import {
  HostJoinRequestDto,
  HostJoinResponseDto,
  ParticipantJoinRequestDto,
  ParticipantJoinResponseDto,
  PublicMeetingDto,
  ResolveJoinRequestDto,
  ResolveJoinResponseDto,
} from './dto/join-links.dto.js';
import { JoinLinksService } from './join-links.service.js';

function correlationOf(req: Request): string {
  const header = req.headers[CORRELATION_ID_HEADER];
  return typeof header === 'string' ? header : '';
}

function toPublicMeetingDto(
  meeting: Meeting,
  occurrence: MeetingOccurrence | null,
): PublicMeetingDto {
  return {
    id: meeting.id,
    title: meeting.title,
    timezone: occurrence?.timezone ?? meeting.timezone,
    durationMinutes: occurrence?.durationMinutes ?? meeting.durationMinutes,
    occurrenceId: occurrence?.id ?? null,
  };
}

/**
 * T051 — public meeting join (FR-017..FR-023, US3). @Public(); composes the
 * feature-001 guest flow for participant identity (display name only, Article
 * III). The DB JoinLink row is authoritative on every use (R3); the
 * participant path NEVER issues a host token (FR-022/US3-AS2).
 */
@ApiTags('join')
@Controller('join')
export class JoinController {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly tokens: TokenService,
    private readonly joinLinks: JoinLinksService,
    private readonly audit: AuditRecorder,
  ) {}

  @Public()
  @Post('resolve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Resolve a join token to meeting state without admitting (US2-AS3/AS5)' })
  @ApiOkResponse({ type: ResolveJoinResponseDto })
  async resolve(
    @Body() dto: ResolveJoinRequestDto,
    @Req() req: Request,
  ): Promise<ResolveJoinResponseDto> {
    const correlationId = correlationOf(req);
    // Try participant first, then host (the purpose disambiguates).
    const role = await this.detectRole(dto.token);
    if (role === null) {
      await this.audit.record(
        IdentityEvents.guestEntryRefused({
          organizationId: null,
          authorizationId: null,
          reason: 'invalid_join_token',
          correlationId,
        }),
      );
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'JOIN_LINK_INVALID',
        'The join link is not valid',
      );
    }
    const verified = await this.joinLinks
      .verify(dto.token, role, 'none')
      .catch(async (err: unknown) => {
        if (err instanceof AppException) {
          await this.audit.record(
            IdentityEvents.guestEntryRefused({
              organizationId: null,
              authorizationId: null,
              reason: err.code,
              correlationId,
            }),
          );
        }
        throw err;
      });

    const startsAt =
      verified.occurrence?.startsAt ??
      verified.meeting.startedAt ??
      verified.meeting.createdAt;
    return {
      meeting: toPublicMeetingDto(verified.meeting, verified.occurrence),
      role,
      joinState: verified.joinState,
      startsAt: startsAt.toISOString(),
      timezone: verified.occurrence?.timezone ?? verified.meeting.timezone,
    };
  }

  @Public()
  @Post('participant')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Participant join — display name only, reuses the 001 guest model (Article III)' })
  @ApiCreatedResponse({ type: ParticipantJoinResponseDto })
  async participant(
    @Body() dto: ParticipantJoinRequestDto,
    @Req() req: Request,
  ): Promise<ParticipantJoinResponseDto> {
    const correlationId = correlationOf(req);
    const verified = await this.joinLinks
      .verify(dto.token, 'PARTICIPANT', 'state', { passcode: dto.passcode })
      .catch(async (err: unknown) => {
        if (err instanceof AppException) {
          // Feature 028 — a passcode refusal is additionally recorded as a typed
          // meeting_access event (PII-free; the JoinLink target id is in scope here).
          if (err.code === 'PASSCODE_INVALID') {
            await this.audit.record(
              MeetingAccessEvents.passcodeRefused({
                organizationId: null,
                actor: { actorType: 'SYSTEM' },
                joinLinkId: 'unknown',
                reason: 'wrong_or_missing_passcode',
                correlationId,
              }),
            );
          }
          await this.audit.record(
            IdentityEvents.guestEntryRefused({
              organizationId: null,
              authorizationId: null,
              reason: err.code,
              correlationId,
            }),
          );
        }
        throw err;
      });

    const meetingRef = verified.occurrence?.id ?? verified.meeting.id;
    const orgId = verified.meeting.organizationId;

    const guest = await this.prisma.$transaction(async (tx) => {
      // Create/look-up the backing GuestJoinAuthorization for this link.
      let authorization = await tx.guestJoinAuthorization.findFirst({
        where: {
          organizationId: orgId,
          meetingRef,
          createdByAccountId: verified.link.createdByAccountId,
          revokedAt: null,
        },
      });
      authorization ??= await tx.guestJoinAuthorization.create({
        data: {
          organizationId: orgId,
          meetingRef,
          createdByAccountId: verified.link.createdByAccountId,
          expiresAt: verified.link.validUntil,
        },
      });

      const created = await tx.guestIdentity.create({
        data: {
          organizationId: orgId,
          joinAuthorizationId: authorization.id,
          meetingRef,
          displayName: dto.displayName,
        },
      });
      await this.audit.record(
        IdentityEvents.guestIdentified({
          organizationId: orgId,
          guestId: created.id,
          authorizationId: authorization.id,
          meetingRef,
          displayName: dto.displayName,
          correlationId,
        }),
        tx,
      );
      return { identity: created, authorization };
    });

    // Feature 028 — the single-identity binding gate (US2), enforced at redemption now
    // that the redeemer's identity key (`guest:<id>`) is known. A legacy unbound link is
    // a no-op (UNBOUND). The FIRST redeemer consumes the binding (CONSUMED → recorded); a
    // SECOND distinct identity is refused 403 LINK_BINDING_VIOLATION (recorded) — the
    // freshly-created GuestIdentity has no admitted arrival, so a refusal leaves no usable
    // session (anti-impostor/anti-leak).
    const redeemerKey = `guest:${guest.identity.id}`;
    const binding = await this.joinLinks.enforceBinding(verified.link.id, redeemerKey);
    if (binding.kind === 'VIOLATION') {
      await this.audit.record(
        MeetingAccessEvents.bindingViolation({
          organizationId: orgId,
          actor: { actorType: 'GUEST', actorGuestId: guest.identity.id },
          joinLinkId: verified.link.id,
          correlationId,
        }),
      );
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'LINK_BINDING_VIOLATION',
        'This link is bound to a different participant',
      );
    }
    if (binding.kind === 'CONSUMED' && verified.link.boundInviteeId !== null) {
      await this.audit.record(
        MeetingAccessEvents.bindingConsumed({
          organizationId: orgId,
          actor: { actorType: 'GUEST', actorGuestId: guest.identity.id },
          joinLinkId: verified.link.id,
          inviteeId: verified.link.boundInviteeId,
          correlationId,
        }),
      );
    }

    const guestToken = await this.tokens.signGuestSessionToken(
      { sub: guest.identity.id, org: orgId, meetingRef },
      guest.authorization.expiresAt,
    );

    return {
      guest: {
        id: guest.identity.id,
        displayName: guest.identity.displayName,
        meetingRef: guest.identity.meetingRef,
        organizationId: guest.identity.organizationId,
        kind: 'guest',
      },
      guestToken,
      meeting: toPublicMeetingDto(verified.meeting, verified.occurrence),
    };
  }

  @Public()
  @Post('host')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Host join — exchange a host link for a short-lived host-scoped token (US3-AS3)' })
  @ApiOkResponse({ type: HostJoinResponseDto })
  async host(
    @Body() dto: HostJoinRequestDto,
    @Req() req: Request,
  ): Promise<HostJoinResponseDto> {
    const correlationId = correlationOf(req);
    const verified = await this.joinLinks
      .verify(dto.token, 'HOST', 'state', { passcode: dto.passcode })
      .catch(async (err: unknown) => {
        if (err instanceof AppException) {
          if (err.code === 'PASSCODE_INVALID') {
            await this.audit.record(
              MeetingAccessEvents.passcodeRefused({
                organizationId: null,
                actor: { actorType: 'SYSTEM' },
                joinLinkId: 'unknown',
                reason: 'wrong_or_missing_passcode',
                correlationId,
              }),
            );
          }
          await this.audit.record(
            IdentityEvents.guestEntryRefused({
              organizationId: null,
              authorizationId: null,
              reason: err.code,
              correlationId,
            }),
          );
        }
        throw err;
      });

    // Feature 028 — the binding gate for a bound HOST link (US2). The redeemer key is the
    // meeting's host account (`acct:<hostAccountId>`); a 2nd distinct host identity on a
    // bound host link is refused. A legacy unbound host link is a no-op (UNBOUND).
    const orgId = verified.meeting.organizationId;
    const redeemerKey = `acct:${verified.meeting.hostAccountId}`;
    const binding = await this.joinLinks.enforceBinding(verified.link.id, redeemerKey);
    if (binding.kind === 'VIOLATION') {
      await this.audit.record(
        MeetingAccessEvents.bindingViolation({
          organizationId: orgId,
          actor: { actorType: 'ACCOUNT', actorAccountId: verified.meeting.hostAccountId },
          joinLinkId: verified.link.id,
          correlationId,
        }),
      );
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'LINK_BINDING_VIOLATION',
        'This link is bound to a different participant',
      );
    }
    if (binding.kind === 'CONSUMED' && verified.link.boundInviteeId !== null) {
      await this.audit.record(
        MeetingAccessEvents.bindingConsumed({
          organizationId: orgId,
          actor: { actorType: 'ACCOUNT', actorAccountId: verified.meeting.hostAccountId },
          joinLinkId: verified.link.id,
          inviteeId: verified.link.boundInviteeId,
          correlationId,
        }),
      );
    }

    const hostToken = await this.tokens.signMeetingHostSessionToken({
      mid: verified.meeting.id,
      oid: verified.occurrence?.id,
      org: verified.meeting.organizationId,
      role: 'HOST',
    });

    return {
      role: 'HOST',
      meeting: toPublicMeetingDto(verified.meeting, verified.occurrence),
      hostToken,
    };
  }

  /** Probe the token's purpose to pick a role for /resolve (no DB read). */
  private async detectRole(
    token: string,
  ): Promise<'HOST' | 'PARTICIPANT' | null> {
    if ((await this.tokens.verifyMeetingJoinToken(token, 'PARTICIPANT')) !== null) {
      return 'PARTICIPANT';
    }
    if ((await this.tokens.verifyMeetingJoinToken(token, 'HOST')) !== null) {
      return 'HOST';
    }
    return null;
  }
}
