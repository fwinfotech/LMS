import { Body, Controller, Delete, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { ProductAccountLinkService } from '../application/product-account-link.service';
import { LinkProductAccountDto } from './identity.dto';

/**
 * Cross-product identity linking (integration workstream A). The caller (an authenticated Lumen account)
 * links/unlinks their accounts in other merged products. The link is leak-proof: it is scoped to the
 * caller's tenant+account, requires an email match, and can never hijack a product account already linked
 * elsewhere (enforced in {@link ProductAccountLinkService}).
 */
@ApiTags('identity')
@Controller({ path: 'identity', version: '1' })
@UseGuards(JwtAuthGuard)
export class IdentityController {
  constructor(private readonly links: ProductAccountLinkService) {}

  @Post('links')
  @HttpCode(201)
  create(@CurrentUser() p: Principal, @Body() dto: LinkProductAccountDto) {
    return this.links.link(p, dto.provider, dto.providerAccountId);
  }

  /**
   * Auto-link the caller to every product where an account with their verified email exists (the chosen
   * low-friction UX). Idempotent + best-effort: a product already linked elsewhere, or with no matching
   * email, is skipped. The frontend calls this after login and shows a one-time confirmation from the
   * returned `linked` list.
   */
  @Post('auto-link')
  @HttpCode(200)
  autoLink(@CurrentUser() p: Principal) {
    return this.links.autoLinkForCaller(p);
  }

  @Get('links')
  list(@CurrentUser() p: Principal) {
    return this.links.list(p);
  }

  /**
   * Which merged products the caller can access (derived from their links). The unified shell calls this
   * to gate the Meetings/Workspace pillars on a real signal instead of build-time feature flags.
   */
  @Get('access')
  access(@CurrentUser() p: Principal) {
    return this.links.accessibleProducts(p);
  }

  @Delete('links/:provider')
  @HttpCode(204)
  async remove(@CurrentUser() p: Principal, @Param('provider') provider: string): Promise<void> {
    await this.links.unlink(p, provider);
  }
}
