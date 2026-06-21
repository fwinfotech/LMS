import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/database';
import type {
  OrgEntitlements,
  OrgNumericLimits,
  PlanEntitlements,
  SubscriptionStatusValue,
} from '@repo/shared';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';

/**
 * T017 — the single entitlement resolution (research B4 / data-model §8 /
 * contracts/entitlements.md). `resolve(orgId)` loads the org Subscription
 * (+ Plan), ENABLED add-ons and ACTIVE seat grants, applies the status policy,
 * and returns an in-memory OrgEntitlements (NOT a stored row). It is the single
 * method the four FROZEN seam adapters, the `entitlements` GET, and any other
 * feature call.
 *
 * It uses the GLOBAL PRISMA client filtered explicitly by `organizationId`
 * (rather than the request-scoped TenantPrismaService) so it is callable from
 * the meetingId-keyed capacity adapters (003/004), the sweeper, and the webhook
 * handler — all of which resolve an org outside an @OrgScoped request. Every
 * query carries the explicit org filter (Article VII).
 */
@Injectable()
export class EntitlementService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  /** The safe-permissive numeric default (every cap unbounded). */
  private emptyLimits(): OrgNumericLimits {
    return {
      maxDurationMinutes: null,
      maxConcurrentActiveMeetings: null,
      maxRoomParticipants: null,
      maxMediaParticipants: null,
      fileMaxSizeBytes: null,
      fileAllowedMimeTypes: null,
      maxSeats: null,
    };
  }

  async resolve(organizationId: string): Promise<OrgEntitlements> {
    const subscription = await this.prisma.subscription.findUnique({
      where: { organizationId },
      include: { plan: true },
    });

    // No subscription row → safe-permissive numeric default + default-deny premium.
    if (subscription === null) {
      return {
        organizationId,
        status: 'NONE',
        seatAllowance: 0,
        limits: this.emptyLimits(),
        features: new Set<string>(),
      };
    }

    const status = subscription.status as SubscriptionStatusValue;
    const paidActive = this.paidEntitlementsActive(status, subscription.pastDueSince);

    // ACTIVE seat grants (counted into the allowance regardless of paid-status —
    // a granted seat is a granted seat; the sweeper expires them server-side).
    const activeGrants = await this.prisma.seatGrant.findMany({
      where: { organizationId, status: 'ACTIVE' },
      select: { seats: true },
    });
    const grantSeats = activeGrants.reduce((sum, g) => sum + g.seats, 0);

    if (!paidActive || subscription.plan === null) {
      // Beyond grace / lapsed / cancelled / no plan → free-tier-or-none: paid gates
      // withdrawn, numeric limits unbounded (safe-permissive), grants still count.
      return {
        organizationId,
        status,
        seatAllowance: subscription.seats + grantSeats,
        limits: this.emptyLimits(),
        features: new Set<string>(),
      };
    }

    // Paid-active: full plan ∪ enabled add-ons.
    const planEnt = this.asPlanEntitlements(subscription.plan.entitlements);
    let limits = this.applyLimits(this.emptyLimits(), planEnt.limits);
    const features = new Set<string>(planEnt.features);

    const enabledAddOns = await this.prisma.subscriptionAddOn.findMany({
      where: { organizationId, status: 'ENABLED' },
      include: { addOn: true },
    });
    for (const link of enabledAddOns) {
      const addOnEnt = this.asPlanEntitlements(link.addOn.entitlements);
      limits = this.applyLimits(limits, addOnEnt.limits, /* raiseCeiling */ true);
      for (const f of addOnEnt.features) features.add(f);
    }

    return {
      organizationId,
      status,
      seatAllowance: subscription.seats + grantSeats,
      limits,
      features,
    };
  }

  /** Per-capability helper: default-deny an absent key. */
  async isEntitled(organizationId: string, featureKey: string): Promise<boolean> {
    const ent = await this.resolve(organizationId);
    return ent.features.has(featureKey);
  }

  /**
   * Feature 019 — the public-API per-minute rate-limit allowance for an org. Reads
   * an OPTIONAL `apiRateLimitPerMinute` integer from the paid-active plan's
   * entitlements blob (a plan can raise it; an absent value / no paid plan → the
   * safe-permissive `fallback`). The API enforces fair use WITHIN the plan (FR-005).
   */
  async apiRateLimitPerMinute(
    organizationId: string,
    fallback: number,
  ): Promise<number> {
    const subscription = await this.prisma.subscription.findUnique({
      where: { organizationId },
      include: { plan: true },
    });
    if (subscription === null || subscription.plan === null) return fallback;
    const status = subscription.status as SubscriptionStatusValue;
    if (!this.paidEntitlementsActive(status, subscription.pastDueSince)) {
      return fallback;
    }
    const raw = subscription.plan.entitlements;
    if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) {
      const limits = (raw as Record<string, unknown>)['limits'];
      if (limits !== null && typeof limits === 'object' && !Array.isArray(limits)) {
        const value = (limits as Record<string, unknown>)['apiRateLimitPerMinute'];
        if (typeof value === 'number' && Number.isInteger(value) && value > 0) {
          return value;
        }
      }
    }
    return fallback;
  }

  /** Per-capability helper: the numeric limit (null = unbounded). */
  async limit(
    organizationId: string,
    key: keyof OrgNumericLimits,
  ): Promise<number | readonly string[] | null> {
    const ent = await this.resolve(organizationId);
    return ent.limits[key];
  }

  /**
   * The status policy: TRIALING/ACTIVE → paid; PAST_DUE within grace → paid;
   * PAST_DUE beyond grace / LAPSED / CANCELLED → not paid.
   */
  private paidEntitlementsActive(
    status: SubscriptionStatusValue,
    pastDueSince: Date | null,
  ): boolean {
    if (status === 'TRIALING' || status === 'ACTIVE') return true;
    if (status === 'PAST_DUE') {
      if (pastDueSince === null) return true; // no marker → treat as within grace
      const graceMs = this.env.pastDueGraceDays * 86_400_000;
      return Date.now() <= pastDueSince.getTime() + graceMs;
    }
    return false; // LAPSED / CANCELLED
  }

  /** Coerce a catalog `entitlements` JSON blob into the typed shape (safe defaults). */
  private asPlanEntitlements(raw: unknown): PlanEntitlements {
    if (raw === null || typeof raw !== 'object') {
      return { limits: {}, features: [] };
    }
    const obj = raw as Record<string, unknown>;
    const limits =
      obj['limits'] !== null && typeof obj['limits'] === 'object'
        ? (obj['limits'] as PlanEntitlements['limits'])
        : {};
    const features = Array.isArray(obj['features'])
      ? (obj['features'].filter((f): f is string => typeof f === 'string'))
      : [];
    return { limits, features };
  }

  /**
   * Merge a source's numeric limits onto the accumulator. For the plan (base)
   * source we set the value; for add-ons (`raiseCeiling`) we take the MAX so an
   * add-on can only raise a ceiling, never lower it.
   */
  private applyLimits(
    base: OrgNumericLimits,
    source: PlanEntitlements['limits'],
    raiseCeiling = false,
  ): OrgNumericLimits {
    const out: OrgNumericLimits = { ...base };
    for (const key of Object.keys(source) as (keyof OrgNumericLimits)[]) {
      const value = source[key];
      if (key === 'fileAllowedMimeTypes') {
        if (Array.isArray(value)) {
          out.fileAllowedMimeTypes = value.filter(
            (v): v is string => typeof v === 'string',
          );
        }
        continue;
      }
      if (value === null) {
        // Explicit null = unbounded for that capability on this source.
        if (!raiseCeiling) out[key] = null;
        continue;
      }
      if (typeof value === 'number') {
        const current = out[key];
        if (raiseCeiling && typeof current === 'number') {
          out[key] = Math.max(current, value);
        } else {
          out[key] = value;
        }
      }
    }
    return out;
  }
}
