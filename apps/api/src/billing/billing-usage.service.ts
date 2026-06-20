import { Inject, Injectable } from '@nestjs/common';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import type {
  CogsViewDto,
  DunningViewDto,
  MeteredUsageViewDto,
} from './dto/usage-views.dto.js';

/**
 * Feature 040 (T013) — the request-scoped read service backing BillingUsageController. Reads the
 * org's metered usage (summed per meter/period), the derived COGS read-model facts, and the
 * dunning schedules — all THROUGH the tenant client, so a foreign org's rows are invisible by
 * construction (tenant isolation). The COGS read hits the read-model only, NEVER the hot source
 * tables (FR-005). All money is integer minor units; BigInt quantities surface as decimal strings.
 */
@Injectable()
export class BillingUsageService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  /** GET — this org's metered usage, summed per (meter, period). */
  async getUsage(): Promise<MeteredUsageViewDto> {
    const grouped = await this.tenantPrisma.tenant.meteredUsage.groupBy({
      by: ['meter', 'periodKey'],
      where: { organizationId: this.tenantPrisma.organizationId },
      _sum: { quantityMicro: true },
      orderBy: [{ periodKey: 'desc' }, { meter: 'asc' }],
    });
    return {
      items: grouped.map((g) => ({
        meter: g.meter,
        periodKey: g.periodKey,
        quantityMicro: (g._sum.quantityMicro ?? 0n).toString(),
      })),
    };
  }

  /** GET — this org's COGS read-model facts (facts only; never the hot tables). */
  async getCogs(): Promise<CogsViewDto> {
    const rows = await this.tenantPrisma.tenant.cogsDailyFact.findMany({
      where: { organizationId: this.tenantPrisma.organizationId },
      orderBy: [{ bucketDate: 'desc' }, { meter: 'asc' }],
    });
    const totalCostMinor = rows.reduce((sum, r) => sum + r.costMinor, 0);
    return {
      currency: this.env.billingCurrency,
      items: rows.map((r) => ({
        bucketDate: r.bucketDate.toISOString().slice(0, 10),
        meter: r.meter,
        quantityMicro: r.quantityMicro.toString(),
        costMinor: r.costMinor,
      })),
      totalCostMinor,
    };
  }

  /** GET — this org's dunning schedules (newest first). */
  async getDunning(): Promise<DunningViewDto> {
    const rows = await this.tenantPrisma.tenant.dunningSchedule.findMany({
      where: { organizationId: this.tenantPrisma.organizationId },
      orderBy: [{ openedAt: 'desc' }, { id: 'desc' }],
    });
    return {
      items: rows.map((r) => ({
        id: r.id,
        status: r.status,
        attempt: r.attempt,
        maxAttempts: r.maxAttempts,
        nextAttemptAt: r.nextAttemptAt.toISOString(),
        openedAt: r.openedAt.toISOString(),
        resolvedAt: r.resolvedAt?.toISOString() ?? null,
      })),
    };
  }
}
