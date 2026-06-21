import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/conferencing-db';
import { correlationId } from '@repo/conferencing-domain';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { BillingEvents } from './billing-events.js';
import type { DowngradeNoticeDto, SubscriptionViewDto } from './dto/billing-views.dto.js';

/**
 * T023 — the SubscriptionService (US1, US3). Reads the org subscription
 * (synthesizing the NONE view when no row exists), and changes the plan
 * self-serve (validate selectable, enforce the seat floor on a downgrade, compute
 * the clamp-forward downgradeNotice, persist + audit in the same transaction).
 * The status is NEVER client-settable (no status PUT) — it transitions only via
 * the sweeper or an applied webhook.
 */
@Injectable()
export class SubscriptionService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
  ) {}

  /** GET — the subscription view (or the synthesized NONE view). */
  async getSubscription(): Promise<SubscriptionViewDto> {
    const orgId = this.tenantPrisma.organizationId;
    return this.buildView(orgId);
  }

  /** PUT — change the plan. Returns the view (+ downgradeNotice when applicable). */
  async changePlan(planKey: string, actorAccountId: string): Promise<SubscriptionViewDto> {
    const orgId = this.tenantPrisma.organizationId;
    const cid = correlationId();

    const plan = await this.prisma.plan.findUnique({ where: { key: planKey } });
    if (plan === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Unknown plan');
    }
    if (!plan.isActive) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'PLAN_NOT_SELECTABLE',
        'This plan is retired and cannot be selected',
      );
    }

    const activeMembers = await this.countActiveMembers(orgId);

    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.subscription.findUnique({
        where: { organizationId: orgId },
      });

      // Seat floor: the resulting allowance must cover active members. For a new
      // subscription the base seats follow the plan's baseSeats.
      const baseSeats = existing?.seats ?? plan.baseSeats;
      const grantSeats = await this.sumActiveGrantSeats(tx, orgId, existing?.id);
      const allowance = baseSeats + grantSeats;
      if (allowance < activeMembers) {
        throw new AppException(
          HttpStatus.CONFLICT,
          'SEAT_FLOOR_BREACH',
          `The plan's seat allowance (${allowance}) is below the active member count (${activeMembers}); add seats first`,
          { details: { allowance, activeMembers } },
        );
      }

      const oldValue =
        existing === null
          ? null
          : {
              planKey: existing.planId === null ? null : await this.planKeyOf(tx, existing.planId),
            };
      const newValue = { planKey: plan.key };

      if (existing === null) {
        await tx.subscription.create({
          data: {
            organizationId: orgId,
            planId: plan.id,
            status: 'ACTIVE',
            seats: plan.baseSeats,
          },
        });
      } else {
        await tx.subscription.update({
          where: { organizationId: orgId },
          data: { planId: plan.id },
        });
      }

      await this.audit.record(
        BillingEvents.planChanged({
          organizationId: orgId,
          actorAccountId,
          correlationId: cid,
          oldValue,
          newValue,
        }),
        tx,
      );
    });

    const view = await this.buildView(orgId);
    const downgradeNotice = await this.computeDowngradeNotice(orgId, plan.id);
    return downgradeNotice === null ? view : { ...view, downgradeNotice };
  }

  private async planKeyOf(
    tx: {
      plan: {
        findUnique: (a: {
          where: { id: string };
          select: { key: true };
        }) => Promise<{ key: string } | null>;
      };
    },
    planId: string,
  ): Promise<string | null> {
    const p = await tx.plan.findUnique({ where: { id: planId }, select: { key: true } });
    return p?.key ?? null;
  }

  private async buildView(orgId: string): Promise<SubscriptionViewDto> {
    const subscription = await this.prisma.subscription.findUnique({
      where: { organizationId: orgId },
      include: { plan: true, paymentMethods: true },
    });
    const activeMembers = await this.countActiveMembers(orgId);

    if (subscription === null) {
      return {
        planKey: null,
        status: 'NONE',
        seats: 0,
        seatAllowance: 0,
        activeMembers,
        trialEndsAt: null,
        currentPeriodStart: null,
        currentPeriodEnd: null,
        pastDueSince: null,
        hasPaymentMethod: false,
        paymentMethodHint: null,
      };
    }

    const grantSeats = (
      await this.prisma.seatGrant.findMany({
        where: { organizationId: orgId, status: 'ACTIVE' },
        select: { seats: true },
      })
    ).reduce((sum, g) => sum + g.seats, 0);

    const defaultPm =
      subscription.paymentMethods.find((pm) => pm.isDefault) ??
      subscription.paymentMethods[0] ??
      null;

    return {
      planKey: subscription.plan?.key ?? null,
      status: subscription.status,
      seats: subscription.seats,
      seatAllowance: subscription.seats + grantSeats,
      activeMembers,
      trialEndsAt: subscription.trialEndsAt?.toISOString() ?? null,
      currentPeriodStart: subscription.currentPeriodStart?.toISOString() ?? null,
      currentPeriodEnd: subscription.currentPeriodEnd?.toISOString() ?? null,
      pastDueSince: subscription.pastDueSince?.toISOString() ?? null,
      hasPaymentMethod: defaultPm !== null,
      paymentMethodHint:
        defaultPm === null ? null : { brand: defaultPm.brandHint, last4: defaultPm.last4Hint },
    };
  }

  /** Compare the new plan's numeric limits against current usage (clamp-forward). */
  private async computeDowngradeNotice(
    orgId: string,
    planId: string,
  ): Promise<DowngradeNoticeDto | null> {
    const plan = await this.prisma.plan.findUnique({ where: { id: planId } });
    if (plan === null) return null;
    const limits = this.limitsOf(plan.entitlements);
    const exceeds: string[] = [];

    const maxSeats = limits['maxSeats'];
    const subscription = await this.prisma.subscription.findUnique({
      where: { organizationId: orgId },
      select: { seats: true },
    });
    if (typeof maxSeats === 'number' && subscription !== null && subscription.seats > maxSeats) {
      exceeds.push('maxSeats');
    }

    const maxConcurrent = limits['maxConcurrentActiveMeetings'];
    if (typeof maxConcurrent === 'number') {
      const activeCount = await this.prisma.meeting.count({
        where: {
          organizationId: orgId,
          status: { in: ['SCHEDULED', 'STARTED'] },
        },
      });
      if (activeCount > maxConcurrent) exceeds.push('maxConcurrentActiveMeetings');
    }

    return exceeds.length === 0 ? null : { exceeds, policy: 'clamp_forward' };
  }

  private limitsOf(raw: unknown): Record<string, unknown> {
    if (raw === null || typeof raw !== 'object') return {};
    const obj = raw as Record<string, unknown>;
    return obj['limits'] !== null && typeof obj['limits'] === 'object'
      ? (obj['limits'] as Record<string, unknown>)
      : {};
  }

  private async countActiveMembers(orgId: string): Promise<number> {
    return this.prisma.membership.count({
      where: { organizationId: orgId, status: 'ACTIVE' },
    });
  }

  private async sumActiveGrantSeats(
    tx: {
      seatGrant: {
        findMany: (a: {
          where: Record<string, unknown>;
          select: { seats: true };
        }) => Promise<{ seats: number }[]>;
      };
    },
    orgId: string,
    subscriptionId: string | undefined,
  ): Promise<number> {
    if (subscriptionId === undefined) return 0;
    const grants = await tx.seatGrant.findMany({
      where: { organizationId: orgId, status: 'ACTIVE' },
      select: { seats: true },
    });
    return grants.reduce((sum, g) => sum + g.seats, 0);
  }
}
