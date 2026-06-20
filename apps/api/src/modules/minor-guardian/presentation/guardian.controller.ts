import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { GuardianConsentService } from '../application/guardian-consent.service';
import { GuardianLinkService } from '../application/guardian-link.service';
import { NotYourWardError } from '../domain/errors';
import {
  ConfirmLinkDto,
  RecordWardConsentDto,
  RequestConsentChallengeDto,
  RequestLinkDto,
} from './guardian.dto';

/** Guardian-facing linkage + ward-consent routes (036). All under the authenticated guardian principal. */
@ApiTags('guardians')
@Controller({ path: 'guardians', version: '1' })
@UseGuards(JwtAuthGuard)
export class GuardianController {
  constructor(
    private readonly linkService: GuardianLinkService,
    private readonly consentService: GuardianConsentService,
  ) {}

  @Post('links')
  requestLink(@CurrentUser() user: Principal, @Body() dto: RequestLinkDto) {
    return this.linkService.requestLink(user, dto.minorAccountId, dto.relationship);
  }

  @Post('links/:linkId/confirm')
  @HttpCode(200)
  confirmLink(
    @CurrentUser() user: Principal,
    @Param('linkId', new ParseUUIDPipe()) linkId: string,
    @Body() dto: ConfirmLinkDto,
  ) {
    return this.linkService.confirmLink(user, linkId, dto.token);
  }

  @Post('links/:linkId/revoke')
  @HttpCode(200)
  revokeLink(@CurrentUser() user: Principal, @Param('linkId', new ParseUUIDPipe()) linkId: string) {
    return this.linkService.revokeLink(user, linkId);
  }

  @Get('wards')
  listWards(@CurrentUser() user: Principal) {
    return this.linkService.listMyWards(user);
  }

  /**
   * Issue a fresh per-purpose verified-contact challenge for a ward, so the guardian can then record a
   * consent decision (FR-009). Requires an active link to the ward.
   */
  @Post('wards/:minorAccountId/consents/challenge')
  @HttpCode(200)
  async requestConsentChallenge(
    @CurrentUser() user: Principal,
    @Param('minorAccountId', new ParseUUIDPipe()) minorAccountId: string,
    @Body() dto: RequestConsentChallengeDto,
  ) {
    await this.assertActiveWard(user, minorAccountId);
    await this.linkService.issueChallenge(
      user.tenantId,
      user.accountId,
      minorAccountId,
      dto.purpose,
    );
    return { challengeIssued: true, purpose: dto.purpose };
  }

  @Post('wards/:minorAccountId/consents')
  recordWardConsent(
    @CurrentUser() user: Principal,
    @Param('minorAccountId', new ParseUUIDPipe()) minorAccountId: string,
    @Body() dto: RecordWardConsentDto,
  ) {
    return this.consentService.record(
      user,
      minorAccountId,
      dto.purpose,
      dto.granted,
      dto.challengeToken,
    );
  }

  private async assertActiveWard(user: Principal, minorAccountId: string): Promise<void> {
    const wards = await this.linkService.listMyWards(user);
    if (!wards.some((w) => w.minorAccountId === minorAccountId)) throw new NotYourWardError();
  }
}
