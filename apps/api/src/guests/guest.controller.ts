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
import type { PrismaClient } from '@repo/database';
import type { Request } from 'express';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { IdentityEvents } from '../audit/identity-access-events.js';
import { TokenService } from '../auth/token.service.js';
import { AppException } from '../common/app.exception.js';
import { Public } from '../common/decorators/public.decorator.js';
import { CORRELATION_ID_HEADER } from '../correlation-id.middleware.js';
import { PRISMA } from '../database/database.module.js';
import {
  GuestIdentifyRequestDto,
  GuestIdentifyResponseDto,
  GuestResumeRequestDto,
} from './dto/guests.dto.js';

function correlationOf(req: Request): string {
  const header = req.headers[CORRELATION_ID_HEADER];
  return typeof header === 'string' ? header : '';
}

/**
 * T064 — public guest endpoints (FR-034..FR-037, research R3). Validation
 * always re-checks the DB row (expiresAt/revokedAt), never just the JWT
 * (FR-037). Guests provide ONLY a display name (FR-039, Article III);
 * refusals create no identity and are audited.
 */
@ApiTags('guests')
@Controller('guest')
export class GuestController {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly tokens: TokenService,
    private readonly audit: AuditRecorder,
  ) {}

  private async assertAuthorizationLive(
    authorizationId: string,
    correlationId: string,
  ) {
    const authorization =
      await this.prisma.guestJoinAuthorization.findUnique({
        where: { id: authorizationId },
      });
    if (authorization === null) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'INVALID_TOKEN',
        'The join link is not valid',
      );
    }
    if (authorization.revokedAt !== null) {
      await this.audit.record(
        IdentityEvents.guestEntryRefused({
          organizationId: authorization.organizationId,
          authorizationId: authorization.id,
          reason: 'authorization_revoked',
          correlationId,
        }),
      );
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'GUEST_AUTHORIZATION_REVOKED',
        'This meeting link is no longer valid — it was revoked',
      );
    }
    if (authorization.expiresAt <= new Date()) {
      await this.audit.record(
        IdentityEvents.guestEntryRefused({
          organizationId: authorization.organizationId,
          authorizationId: authorization.id,
          reason: 'authorization_expired',
          correlationId,
        }),
      );
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'GUEST_AUTHORIZATION_EXPIRED',
        'This meeting link has expired — request a fresh link',
      );
    }
    return authorization;
  }

  @Public()
  @Post('identify')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'Exchange a join token + claimed display name for a guest identity (no account, no email — FR-039)',
  })
  @ApiCreatedResponse({ type: GuestIdentifyResponseDto })
  async identify(
    @Body() dto: GuestIdentifyRequestDto,
    @Req() req: Request,
  ): Promise<GuestIdentifyResponseDto> {
    const correlationId = correlationOf(req);
    const payload = await this.tokens.verifyGuestJoinToken(dto.joinToken);
    if (payload === null) {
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
        'INVALID_TOKEN',
        'The join link is not valid',
      );
    }

    // FR-037 — the DB row is authoritative, not the JWT.
    const authorization = await this.assertAuthorizationLive(
      payload.jti,
      correlationId,
    );

    const guest = await this.prisma.$transaction(async (tx) => {
      const created = await tx.guestIdentity.create({
        data: {
          organizationId: authorization.organizationId,
          joinAuthorizationId: authorization.id,
          meetingRef: authorization.meetingRef,
          displayName: dto.displayName,
        },
      });
      await this.audit.record(
        IdentityEvents.guestIdentified({
          organizationId: authorization.organizationId,
          guestId: created.id,
          authorizationId: authorization.id,
          meetingRef: authorization.meetingRef,
          displayName: dto.displayName,
          correlationId,
        }),
        tx,
      );
      return created;
    });

    const guestToken = await this.tokens.signGuestSessionToken(
      {
        sub: guest.id,
        org: authorization.organizationId,
        meetingRef: authorization.meetingRef,
      },
      authorization.expiresAt,
    );

    return {
      guest: {
        id: guest.id,
        displayName: guest.displayName,
        meetingRef: guest.meetingRef,
        organizationId: guest.organizationId,
        kind: 'guest',
      },
      guestToken,
    };
  }

  @Public()
  @Post('resume')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Reconnect within the validity window — resolves to the SAME guest identity (FR-036)',
  })
  @ApiOkResponse({ type: GuestIdentifyResponseDto })
  async resume(
    @Body() dto: GuestResumeRequestDto,
    @Req() req: Request,
  ): Promise<GuestIdentifyResponseDto> {
    const correlationId = correlationOf(req);
    const payload = await this.tokens.verifyGuestSessionToken(dto.guestToken);
    if (payload === null) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'INVALID_TOKEN',
        'The guest session is not valid — rejoin from the meeting link',
      );
    }

    const guest = await this.prisma.guestIdentity.findUnique({
      where: { id: payload.sub },
    });
    if (guest === null || guest.erasedAt !== null) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'INVALID_TOKEN',
        'The guest session is not valid — rejoin from the meeting link',
      );
    }

    const authorization = await this.assertAuthorizationLive(
      guest.joinAuthorizationId,
      correlationId,
    );

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.guestIdentity.update({
        where: { id: guest.id },
        data: { lastSeenAt: new Date() },
      });
      await this.audit.record(
        IdentityEvents.guestRejoined({
          organizationId: guest.organizationId,
          guestId: guest.id,
          meetingRef: guest.meetingRef,
          correlationId,
        }),
        tx,
      );
      return row;
    });

    const guestToken = await this.tokens.signGuestSessionToken(
      {
        sub: updated.id,
        org: updated.organizationId,
        meetingRef: updated.meetingRef,
      },
      authorization.expiresAt,
    );

    return {
      guest: {
        id: updated.id,
        displayName: updated.displayName,
        meetingRef: updated.meetingRef,
        organizationId: updated.organizationId,
        kind: 'guest',
      },
      guestToken,
    };
  }
}
