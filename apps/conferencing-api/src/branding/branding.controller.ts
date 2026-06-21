import { Body, Controller, Get, Post, Put, Req } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import {
  type BrandPalette,
  deriveAppliedTheme,
  starterThemeFor,
  type StarterThemeKey,
} from '@repo/conferencing-domain';

import type { ActorRequest } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { toBrandingSettingsDto } from './branding.mappers.js';
import { BrandingService, DEFAULT_PALETTE } from './branding.service.js';
import { BrandingResolverService } from './branding-resolver.service.js';
import {
  BrandingPreviewDto,
  BrandingPreviewResultDto,
  BrandingSettingsDto,
  UpdateBrandingDto,
} from './dto/branding.dto.js';

/**
 * Feature 017 — the authenticated branding admin surface (US1/US2/US3/US5;
 * contracts/branding-settings.md, branding-preview.md). GET reads the saved row (or the
 * safe default); PUT upserts it (mutating + privileged → the guard's MFA gate applies)
 * and audits the change in-tx; preview computes the applied theme for a candidate palette
 * without saving (non-mutating, no audit — reports safe:false instead of throwing). A
 * foreign org is NOT_FOUND by the tenant scope; a non-Owner/Admin is 403 (recorded).
 */
@ApiTags('branding')
@Controller('orgs/:orgId/admin/branding')
export class BrandingController {
  constructor(
    private readonly service: BrandingService,
    private readonly resolver: BrandingResolverService,
  ) {}

  @OrgScoped()
  @RequirePermission('branding:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Get the org branding settings + derived applied theme + effective white-label',
  })
  @ApiOkResponse({ type: BrandingSettingsDto })
  async get(@Req() request: ActorRequest): Promise<BrandingSettingsDto> {
    const orgId = requireOrgId(request);
    const row = await this.service.getRow();
    const effective = await this.resolver.build(
      orgId,
      request.actor?.membership?.organization.name ?? '',
      row,
    );
    return toBrandingSettingsDto(effective);
  }

  @OrgScoped()
  @RequirePermission('branding:manage')
  @Put()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Upsert the org branding settings (audited, MFA-gated, white-label entitlement-gated)',
  })
  @ApiOkResponse({ type: BrandingSettingsDto })
  async update(
    @Req() request: ActorRequest,
    @Body() dto: UpdateBrandingDto,
  ): Promise<BrandingSettingsDto> {
    const orgId = requireOrgId(request);
    const saved = await this.service.upsert(dto, requireAccountId(request));
    const effective = await this.resolver.build(
      orgId,
      request.actor?.membership?.organization.name ?? '',
      saved,
    );
    return toBrandingSettingsDto(effective);
  }

  @OrgScoped()
  @RequirePermission('branding:read')
  @Post('preview')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Preview the applied theme + contrast adjustments for a candidate palette (no save)',
  })
  @ApiCreatedResponse({ type: BrandingPreviewResultDto })
  async preview(@Body() dto: BrandingPreviewDto): Promise<BrandingPreviewResultDto> {
    const palette = this.candidatePalette(dto);
    const applied = deriveAppliedTheme(palette, (dto.starterTheme ?? 'NONE') as StarterThemeKey);
    return {
      appliedTheme: {
        tokens: applied.tokens,
        adjustments: applied.adjustments.map((a) => ({ ...a })),
      },
      safe: applied.safe,
      unsafeToken: applied.unsafeToken ?? null,
    };
  }

  /** The candidate palette: an explicit palette, else the starter's, else the default. */
  private candidatePalette(dto: BrandingPreviewDto): BrandPalette {
    if (dto.palette !== undefined) {
      return {
        primary: dto.palette.primary,
        ...(dto.palette.accent !== undefined ? { accent: dto.palette.accent } : {}),
        ...(dto.palette.surface !== undefined ? { surface: dto.palette.surface } : {}),
      };
    }
    if (dto.starterTheme !== undefined && dto.starterTheme !== 'NONE') {
      return starterThemeFor(dto.starterTheme as StarterThemeKey)?.palette ?? DEFAULT_PALETTE;
    }
    return DEFAULT_PALETTE;
  }
}

function requireOrgId(request: ActorRequest): string {
  const orgId = request.organizationId;
  if (orgId === undefined) {
    throw new Error('branding route reached without a resolved organization');
  }
  return orgId;
}

function requireAccountId(request: ActorRequest): string {
  const accountId = request.actor?.accountId;
  if (accountId === undefined || accountId === null) {
    throw new Error('branding PUT reached without an authenticated account');
  }
  return accountId;
}
