import type { PrismaClient } from '@repo/conferencing-db';
import type { PlanEntitlements } from '@repo/conferencing-domain';

/**
 * T011 — the idempotent billing catalog seed (upsert by `key`). Populates the
 * platform-level Plan + AddOn reference catalogs so the catalog/quote +
 * entitlement + seam tests have data. Re-running upserts (never duplicates).
 * Mirrors contracts/plans.md. Amounts are integer minor units (paise).
 *
 * Exposed as a plain function (a `PrismaClient` argument) so both the API
 * (BillingModule bootstrap) and the test harness can call it.
 */

interface PlanSeed {
  key: string;
  name: string;
  description: string;
  vertical: string | null;
  interval: 'MONTH' | 'YEAR';
  perSeatPriceMinor: number;
  flatPriceMinor: number;
  baseSeats: number;
  entitlements: PlanEntitlements;
  isActive: boolean;
}

interface AddOnSeed {
  key: string;
  name: string;
  description: string;
  priceMinor: number;
  entitlements: PlanEntitlements;
  isActive: boolean;
}

export const SEED_PLANS: readonly PlanSeed[] = [
  {
    key: 'free',
    name: 'billing.plan.free.name',
    description: 'billing.plan.free.desc',
    vertical: null,
    interval: 'MONTH',
    perSeatPriceMinor: 0,
    flatPriceMinor: 0,
    baseSeats: 1,
    entitlements: {
      limits: {
        maxDurationMinutes: 40,
        maxConcurrentActiveMeetings: 1,
        maxRoomParticipants: 5,
        maxMediaParticipants: 5,
        fileMaxSizeBytes: 10485760,
        maxSeats: 1,
      },
      features: [],
    },
    isActive: true,
  },
  {
    key: 'team_standard',
    name: 'billing.plan.teamStandard.name',
    description: 'billing.plan.teamStandard.desc',
    vertical: null,
    interval: 'MONTH',
    perSeatPriceMinor: 49900,
    flatPriceMinor: 0,
    baseSeats: 3,
    entitlements: {
      limits: {
        maxDurationMinutes: 240,
        maxConcurrentActiveMeetings: 5,
        maxRoomParticipants: 25,
        maxMediaParticipants: 25,
        fileMaxSizeBytes: 52428800,
        maxSeats: 50,
      },
      features: ['recording'],
    },
    isActive: true,
  },
  {
    key: 'therapy_pro',
    name: 'billing.plan.therapyPro.name',
    description: 'billing.plan.therapyPro.desc',
    vertical: 'therapy',
    interval: 'MONTH',
    perSeatPriceMinor: 99900,
    flatPriceMinor: 0,
    baseSeats: 5,
    entitlements: {
      limits: {
        maxDurationMinutes: null,
        maxConcurrentActiveMeetings: 10,
        maxRoomParticipants: 50,
        maxMediaParticipants: 50,
        fileMaxSizeBytes: 104857600,
        maxSeats: 100,
      },
      // Feature 017 — branding.whiteLabel is a higher-tier branding capability granted
      // by this premium plan (free-form string keys; no 015 schema change). Base branding
      // (logo/colors/etc.) is always available per plan and has NO entitlement key.
      // branding.customDomain is RESERVED for V2 (custom-domain provisioning not built).
      features: ['recording', 'attendance_certificates', 'branding.whiteLabel'],
    },
    isActive: true,
  },
] as const;

export const SEED_ADD_ONS: readonly AddOnSeed[] = [
  {
    key: 'compliance_pack',
    name: 'billing.addon.compliance.name',
    description: 'billing.addon.compliance.desc',
    priceMinor: 49900,
    entitlements: { limits: {}, features: ['compliance_pack', 'legal_hold'] },
    isActive: true,
  },
  {
    key: 'recording_storage',
    name: 'billing.addon.recordingStorage.name',
    description: 'billing.addon.recordingStorage.desc',
    priceMinor: 29900,
    entitlements: { limits: { fileMaxSizeBytes: 524288000 }, features: [] },
    isActive: true,
  },
  {
    // Feature 017 — the white-label add-on grants branding.whiteLabel to any plan
    // (the reseller/premium capability). Read-only consumption by 017; 015 owns pricing.
    key: 'white_label',
    name: 'billing.addon.whiteLabel.name',
    description: 'billing.addon.whiteLabel.desc',
    priceMinor: 99900,
    entitlements: { limits: {}, features: ['branding.whiteLabel'] },
    isActive: true,
  },
] as const;

/** Idempotent upsert of the Plan + AddOn catalogs (re-running never duplicates). */
export async function seedBillingCatalog(prisma: PrismaClient): Promise<void> {
  for (const plan of SEED_PLANS) {
    const data = {
      name: plan.name,
      description: plan.description,
      vertical: plan.vertical,
      interval: plan.interval,
      perSeatPriceMinor: plan.perSeatPriceMinor,
      flatPriceMinor: plan.flatPriceMinor,
      baseSeats: plan.baseSeats,
      entitlements: plan.entitlements as unknown as object,
      isActive: plan.isActive,
    };
    await prisma.plan.upsert({
      where: { key: plan.key },
      create: { key: plan.key, ...data },
      update: data,
    });
  }
  for (const addOn of SEED_ADD_ONS) {
    const data = {
      name: addOn.name,
      description: addOn.description,
      priceMinor: addOn.priceMinor,
      entitlements: addOn.entitlements as unknown as object,
      isActive: addOn.isActive,
    };
    await prisma.addOn.upsert({
      where: { key: addOn.key },
      create: { key: addOn.key, ...data },
      update: data,
    });
  }
}
