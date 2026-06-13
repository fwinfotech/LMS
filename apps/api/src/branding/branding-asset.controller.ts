import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Inject,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOperation,
  ApiParam,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { PrismaClient } from '@repo/database';
import type { Response } from 'express';
import { Logger } from 'nestjs-pino';
import { AppException } from '../common/app.exception.js';
import { Public } from '../common/decorators/public.decorator.js';
import { PRISMA } from '../database/database.module.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import {
  BRAND_ASSET_STORAGE_PORT,
  type BrandAssetStoragePort,
} from './brand-asset-storage.port.js';
import { BrandingService } from './branding.service.js';
import { LogoUploadDto, LogoUploadResultDto } from './dto/branding.dto.js';

/**
 * Feature 017 — brand-asset surface (US1; contracts/branding-assets.md). The logo upload
 * is an authenticated `branding:manage` action (MFA-gated). The asset serve is @Public()
 * (the join page is unauthenticated) but tenant-isolated by construction — the asset id
 * is opaque and resolves to exactly one org (no client org id is accepted; a foreign /
 * unknown id is indistinguishably 404, research R7). Assets are stored encrypted at rest.
 */
@ApiTags('branding')
@Controller()
export class BrandingAssetController {
  constructor(
    private readonly service: BrandingService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(BRAND_ASSET_STORAGE_PORT)
    private readonly storage: BrandAssetStoragePort,
    private readonly logger: Logger,
  ) {}

  @OrgScoped()
  @RequirePermission('branding:manage')
  @Post('orgs/:orgId/admin/branding/logo')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Upload a logo asset (validated type/size, SVG sanitized, MFA-gated)' })
  @ApiCreatedResponse({ type: LogoUploadResultDto })
  async uploadLogo(
    @Req() request: { actor?: { accountId: string } },
    @Body() dto: LogoUploadDto,
  ): Promise<LogoUploadResultDto> {
    const accountId = request.actor?.accountId;
    if (accountId === undefined) {
      throw new Error('branding logo upload reached without an authenticated account');
    }
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(Buffer.from(dto.bytes, 'base64'));
    } catch {
      throw new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', 'Invalid base64 bytes');
    }
    return this.service.uploadLogo({ bytes, contentType: dto.contentType }, accountId);
  }

  @Public()
  @Get('branding/assets/:assetId')
  @ApiProduces('application/octet-stream')
  @ApiOperation({ summary: 'Serve a brand asset — public, resolves org from the opaque asset id only (R7)' })
  async serveAsset(
    @Param('assetId') assetId: string,
    @Res() res: Response,
  ): Promise<void> {
    // Resolve org ONLY via the asset's own row (never a client-supplied org id).
    const asset = await this.prisma.brandAsset.findUnique({ where: { id: assetId } });
    if (asset === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Brand asset not found');
    }
    const bytes = await this.storage.get({ key: asset.storageKey });
    if (bytes === null) {
      // Edge case: stored object absent/unreadable → 404; the surface falls back to
      // no-logo. The condition is logged for operators (Article XIII).
      this.logger.warn(
        { assetId: asset.id, organizationId: asset.organizationId },
        'brand asset bytes missing/unreadable — serving 404 (no-logo fallback)',
      );
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Brand asset bytes unavailable');
    }
    res.setHeader('Content-Type', asset.contentType);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.status(HttpStatus.OK).send(Buffer.from(bytes));
  }
}
