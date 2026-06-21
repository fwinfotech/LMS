import { Controller, Get, HttpCode, HttpStatus, Inject, Param } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import type { PrismaClient } from '@repo/conferencing-db';

import { Public } from '../common/decorators/public.decorator.js';
import { PRISMA } from '../database/database.module.js';
import { TrustCenterDto } from './dto/legal-agreement.dto.js';

/**
 * Feature 026 — the PUBLIC Trust-Center content surface (FR-008/SC-007). `@Public()`, no
 * auth. Returns the CURRENTLY-EFFECTIVE published agreements for the org named by the path
 * `:orgId` (greatest version whose effectiveFrom <= now per agreement), excluding RETIRED
 * agreements and future-dated versions. It is content-only — it NEVER reveals acceptances or
 * any other org data.
 *
 * Request-scope trap (research, branding-public precedent): a @Public route has no
 * actor/membership, so this controller MUST NOT inject the REQUEST-scoped TenantPrismaService
 * — it uses the RAW global PrismaClient scoped EXPLICITLY by the path `:orgId`, so a query can
 * never read another org. An unknown org simply yields an empty list (never leaks existence).
 */
@ApiTags('legal')
@Controller('trust-center')
export class LegalAgreementsPublicController {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  @Public()
  @Get(':orgId/agreements')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: "Read an org's currently-effective published legal agreements (no auth, content-only)",
  })
  @ApiOkResponse({ type: TrustCenterDto })
  async agreements(@Param('orgId') orgId: string): Promise<TrustCenterDto> {
    const now = new Date();
    // ACTIVE agreements for THIS org only; pull each agreement's effective-dated versions
    // (effectiveFrom <= now), newest-version-first, so [0] is the currently-effective one.
    const rows = await this.prisma.legalAgreement.findMany({
      where: { organizationId: orgId, status: 'ACTIVE' },
      orderBy: { createdAt: 'asc' },
      include: {
        versions: {
          where: { effectiveFrom: { lte: now } },
          orderBy: { version: 'desc' },
          take: 1,
        },
      },
    });

    const agreements = rows.flatMap((agreement) => {
      const effective = agreement.versions[0];
      if (effective === undefined) return []; // no currently-effective version → excluded
      return [
        {
          key: agreement.key,
          agreementType: agreement.agreementType,
          name: agreement.name,
          version: effective.version,
          effectiveFrom: effective.effectiveFrom.toISOString(),
          bodyI18nKey: effective.bodyI18nKey,
          bodyByLocale: this.bodyByLocaleView(effective.bodyByLocale),
        },
      ];
    });

    return { agreements };
  }

  private bodyByLocaleView(raw: unknown): Record<string, string> | null {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      return null;
    }
    const out: Record<string, string> = {};
    for (const [k, val] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof val === 'string') out[k] = val;
    }
    return out;
  }
}
