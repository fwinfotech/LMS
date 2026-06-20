import { Controller, Delete, Get, HttpCode, Param, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { Audit } from '../../../common/audit/audit.decorator';
import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { FederationService } from '../application/federation.service';
import { MfaService } from '../application/mfa.service';

/**
 * Self identity management (040 FR-007). Lists the member's federated links + whether they have a
 * password / active second factor, and unlinks a link subject to the last-factor guard (a member can
 * never remove their last remaining way to sign in).
 */
@ApiTags('federation')
@Controller({ path: 'auth/identities', version: '1' })
@UseGuards(JwtAuthGuard)
export class IdentitiesController {
  constructor(
    private readonly federation: FederationService,
    private readonly mfa: MfaService,
  ) {}

  @Get()
  async list(@CurrentUser() user: Principal) {
    const mfaActive = await this.mfa.isActive(user.tenantId, user.accountId);
    return this.federation.getMyIdentities(user, mfaActive);
  }

  @Delete(':linkId')
  @HttpCode(204)
  @Audit('federation.identity_unlinked')
  async unlink(@CurrentUser() user: Principal, @Param('linkId') linkId: string) {
    const [hasPassword, mfaActive] = await Promise.all([
      this.federation.accountHasPassword(user),
      this.mfa.isActive(user.tenantId, user.accountId),
    ]);
    await this.federation.unlinkIdentity(user, linkId, hasPassword, mfaActive);
  }
}
