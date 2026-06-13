import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/database';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import type {
  AddOnCatalogItemDto,
  PlanCatalogDto,
  PlanCatalogItemDto,
} from './dto/billing-views.dto.js';

/**
 * T053 — the PlansService. Returns the ACTIVE platform plan + add-on catalogs with
 * their entitlements + pricing (the quote inputs). Retired entries are omitted.
 * Platform-level reference (the same for every org) — read on the global client.
 */
@Injectable()
export class PlansService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  async getCatalog(): Promise<PlanCatalogDto> {
    const plans = await this.prisma.plan.findMany({
      where: { isActive: true },
      orderBy: { flatPriceMinor: 'asc' },
    });
    const addOns = await this.prisma.addOn.findMany({
      where: { isActive: true },
      orderBy: { priceMinor: 'asc' },
    });
    return {
      currency: this.env.billingCurrency,
      plans: plans.map(
        (p): PlanCatalogItemDto => ({
          key: p.key,
          name: p.name,
          description: p.description,
          vertical: p.vertical,
          interval: p.interval,
          perSeatPriceMinor: p.perSeatPriceMinor,
          flatPriceMinor: p.flatPriceMinor,
          baseSeats: p.baseSeats,
          entitlements: this.asObject(p.entitlements),
        }),
      ),
      addOns: addOns.map(
        (a): AddOnCatalogItemDto => ({
          key: a.key,
          name: a.name,
          description: a.description,
          priceMinor: a.priceMinor,
          entitlements: this.asObject(a.entitlements),
        }),
      ),
    };
  }

  private asObject(raw: unknown): Record<string, unknown> {
    return raw !== null && typeof raw === 'object'
      ? (raw as Record<string, unknown>)
      : {};
  }
}
