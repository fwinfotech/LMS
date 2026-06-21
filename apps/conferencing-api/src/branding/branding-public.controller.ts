import { Body, Controller, HttpCode, HttpStatus, Inject, Post } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { PrismaClient } from '@repo/conferencing-db';

import { TokenService } from '../auth/token.service.js';
import { AppException } from '../common/app.exception.js';
import { Public } from '../common/decorators/public.decorator.js';
import { PRISMA } from '../database/database.module.js';
import { toPublicBrandingDto } from './branding.mappers.js';
import { BrandingResolverService } from './branding-resolver.service.js';
import { PublicBrandingDto, PublicBrandingResolveDto } from './dto/branding.dto.js';

/**
 * Feature 017 — the PUBLIC branded-join resolver (US1/US3; contracts/branding-public.md).
 * `@Public()`, no auth. Resolves the org FROM the join token (token → meeting → owning
 * org) — never from a client-supplied org id, so cross-tenant leakage is unrepresentable
 * (research R8). Returns the EFFECTIVE public branding (white-label already
 * entitlement-checked) or the safe default when the org has none (FR-017). The response
 * is data-minimized — only what the join page renders (no org id, no internal fields).
 */
@ApiTags('branding')
@Controller('branding/join')
export class BrandingPublicController {
  constructor(
    private readonly tokens: TokenService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly resolver: BrandingResolverService,
  ) {}

  @Public()
  @Post('resolve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Resolve a join token to the effective public branding for its org (no org id from client)',
  })
  @ApiOkResponse({ type: PublicBrandingDto })
  async resolve(@Body() dto: PublicBrandingResolveDto): Promise<PublicBrandingDto> {
    // Probe both purposes (the link may be a host or participant link) → org + meeting.
    const payload =
      (await this.tokens.verifyMeetingJoinToken(dto.token, 'PARTICIPANT')) ??
      (await this.tokens.verifyMeetingJoinToken(dto.token, 'HOST'));
    if (payload === null) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'JOIN_LINK_INVALID',
        'The join link is not valid',
      );
    }

    const meeting = await this.prisma.meeting.findFirst({
      where: { id: payload.mid, organizationId: payload.org },
      select: { title: true },
    });
    const effective = await this.resolver.resolve(payload.org);
    const roomNameLabel = this.resolver.resolveRoomNameLabel(effective.roomNamePattern, {
      orgName: effective.organizationName,
      meetingTitle: meeting?.title ?? '',
    });
    return toPublicBrandingDto(effective, roomNameLabel);
  }
}
