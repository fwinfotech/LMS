import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { Audit } from '../../../common/audit/audit.decorator';
import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { FederationService } from '../application/federation.service';
import { CreateProviderDto, UpdateProviderDto } from './federation.dto';

/**
 * Admin identity-provider configuration (040 FR-001/002). Org-admin, resource-scoped (the service checks
 * the actor may manage the named org). The write-only `config` blob is sealed and NEVER reflected back
 * (FR-017) — list/get return only non-secret metadata.
 */
@ApiTags('federation')
@Controller({ path: 'organizations/:orgId/identity-providers', version: '1' })
@UseGuards(JwtAuthGuard)
export class FederationAdminController {
  constructor(private readonly federation: FederationService) {}

  @Get()
  list(@CurrentUser() user: Principal, @Param('orgId') orgId: string) {
    return this.federation.listProviders(user, orgId);
  }

  @Post()
  @Audit('federation.provider_configured')
  create(
    @CurrentUser() user: Principal,
    @Param('orgId') orgId: string,
    @Body() dto: CreateProviderDto,
  ) {
    return this.federation.configureProvider(user, orgId, {
      kind: dto.kind,
      displayName: dto.displayName,
      config: dto.config,
      ...(dto.matchClaim !== undefined ? { matchClaim: dto.matchClaim } : {}),
      ...(dto.jitMode !== undefined ? { jitMode: dto.jitMode } : {}),
      ...(dto.jitEmailDomains !== undefined ? { jitEmailDomains: dto.jitEmailDomains } : {}),
    });
  }

  @Patch(':providerId')
  @HttpCode(200)
  @Audit('federation.provider_configured')
  async update(
    @CurrentUser() user: Principal,
    @Param('orgId') orgId: string,
    @Param('providerId') providerId: string,
    @Body() dto: UpdateProviderDto,
  ) {
    await this.federation.updateProvider(user, orgId, providerId, {
      ...(dto.enabled !== undefined ? { enabled: dto.enabled } : {}),
      ...(dto.displayName !== undefined ? { displayName: dto.displayName } : {}),
      ...(dto.config !== undefined ? { config: dto.config } : {}),
      ...(dto.matchClaim !== undefined ? { matchClaim: dto.matchClaim } : {}),
      ...(dto.jitMode !== undefined ? { jitMode: dto.jitMode } : {}),
      ...(dto.jitEmailDomains !== undefined ? { jitEmailDomains: dto.jitEmailDomains } : {}),
    });
    return { updated: true };
  }

  @Delete(':providerId')
  @HttpCode(204)
  @Audit('federation.provider_deleted')
  async remove(
    @CurrentUser() user: Principal,
    @Param('orgId') orgId: string,
    @Param('providerId') providerId: string,
  ) {
    await this.federation.deleteProvider(user, orgId, providerId);
  }
}
