import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/conferencing-db';
import { correlationId } from '@repo/conferencing-domain';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { BillingEvents } from './billing-events.js';
import type { AddOnItemDto, AddOnsListDto } from './dto/billing-views.dto.js';
import type { AddOnStatusValue } from './dto/update-add-on.dto.js';

/**
 * T053 — the AddOnsService (US6). Lists the catalog ∪ the org's enablement state and
 * enables/disables one add-on (idempotent via the @@unique([subscriptionId, addOnId,
 * status])), emitting addon.enabled/addon.disabled in the same transaction.
 */
@Injectable()
export class AddOnsService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
  ) {}

  /** GET — every active catalog add-on with the org's enablement state. */
  async getAddOns(): Promise<AddOnsListDto> {
    const orgId = this.tenantPrisma.organizationId;
    const catalog = await this.prisma.addOn.findMany({
      where: { isActive: true },
      orderBy: { priceMinor: 'asc' },
    });
    const enabled = await this.prisma.subscriptionAddOn.findMany({
      where: { organizationId: orgId, status: 'ENABLED' },
      include: { addOn: true },
    });
    const enabledKeys = new Set(enabled.map((e) => e.addOn.key));
    return {
      items: catalog.map(
        (a): AddOnItemDto => ({
          key: a.key,
          name: a.name,
          priceMinor: a.priceMinor,
          status: enabledKeys.has(a.key) ? 'ENABLED' : 'DISABLED',
          features: this.featuresOf(a.entitlements),
        }),
      ),
    };
  }

  /** PUT — enable/disable one add-on (idempotent), audited in-tx. */
  async setAddOn(
    addOnKey: string,
    status: AddOnStatusValue,
    actorAccountId: string,
  ): Promise<AddOnItemDto> {
    const orgId = this.tenantPrisma.organizationId;
    const cid = correlationId();

    const addOn = await this.prisma.addOn.findUnique({ where: { key: addOnKey } });
    if (addOn === null || !addOn.isActive) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Unknown add-on');
    }

    await this.prisma.$transaction(async (tx) => {
      const subscription = await tx.subscription.findUnique({
        where: { organizationId: orgId },
      });
      if (subscription === null) {
        throw new AppException(
          HttpStatus.CONFLICT,
          'INVALID_SUBSCRIPTION_STATE',
          'No subscription configured; choose a plan first',
        );
      }

      const existingEnabled = await tx.subscriptionAddOn.findFirst({
        where: { subscriptionId: subscription.id, addOnId: addOn.id, status: 'ENABLED' },
      });

      if (status === 'ENABLED') {
        if (existingEnabled !== null) return; // idempotent no-op
        await tx.subscriptionAddOn.create({
          data: {
            organizationId: orgId,
            subscriptionId: subscription.id,
            addOnId: addOn.id,
            status: 'ENABLED',
            enabledByAccountId: actorAccountId,
            correlationId: cid,
          },
        });
        await this.audit.record(
          BillingEvents.addOnEnabled({
            organizationId: orgId,
            actorAccountId,
            correlationId: cid,
            addOnKey,
          }),
          tx,
        );
        return;
      }

      // status === 'DISABLED'
      if (existingEnabled === null) return; // idempotent no-op
      await tx.subscriptionAddOn.update({
        where: { id: existingEnabled.id },
        data: {
          status: 'DISABLED',
          disabledByAccountId: actorAccountId,
          disabledAt: new Date(),
        },
      });
      await this.audit.record(
        BillingEvents.addOnDisabled({
          organizationId: orgId,
          actorAccountId,
          correlationId: cid,
          addOnKey,
        }),
        tx,
      );
    });

    const isEnabled =
      (await this.prisma.subscriptionAddOn.findFirst({
        where: { organizationId: orgId, addOnId: addOn.id, status: 'ENABLED' },
      })) !== null;
    return {
      key: addOn.key,
      name: addOn.name,
      priceMinor: addOn.priceMinor,
      status: isEnabled ? 'ENABLED' : 'DISABLED',
      features: this.featuresOf(addOn.entitlements),
    };
  }

  private featuresOf(raw: unknown): string[] {
    if (raw === null || typeof raw !== 'object') return [];
    const features = (raw as Record<string, unknown>)['features'];
    return Array.isArray(features)
      ? features.filter((f): f is string => typeof f === 'string')
      : [];
  }
}
