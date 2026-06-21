import type { PrismaClient, UsageMeter } from '@repo/conferencing-db';

/**
 * Feature 040 (T011) — the idempotent COGS cost-rate + coupon catalog seed (upsert by natural
 * key). Populates the platform-level CostRate catalog (one active rate per meter, from
 * COGS_UNIT_COST_BY_METER) + a small starter Coupon catalog so the COGS read-model + the coupon
 * surfaces have data. Re-running upserts (never duplicates). Exposed as a plain function (a
 * `PrismaClient` argument) so both the API bootstrap and the test harness can call it.
 *
 * unitCostMicro = the cost of ONE micro-unit of the meter in minor units × 1e6 (costMinor =
 * round(quantityMicro × unitCostMicro / 1e12)).
 */

const KNOWN_METERS: readonly UsageMeter[] = [
  'SFU_PARTICIPANT_MINUTES',
  'RECORDING_GB_STORED',
  'AI_TRANSCRIPTION_TOKENS',
];

export interface CouponSeed {
  code: string;
  description: string;
  discountType: 'PERCENT' | 'FIXED';
  discountValue: number;
  currency: string | null;
}

/** A small starter coupon catalog (idempotent upsert by code). */
export const SEED_COUPONS: readonly CouponSeed[] = [
  {
    code: 'WELCOME10',
    description: 'billing.coupon.welcome10.desc',
    discountType: 'PERCENT',
    discountValue: 10,
    currency: null,
  },
  {
    code: 'SAVE500INR',
    description: 'billing.coupon.save500inr.desc',
    discountType: 'FIXED',
    discountValue: 50000, // ₹500 in paise
    currency: 'INR',
  },
] as const;

/**
 * Idempotent upsert of the CostRate catalog (from the env unit-cost map) + the Coupon catalog.
 * Re-running never duplicates.
 */
export async function seedBillingCost(
  prisma: PrismaClient,
  unitCostByMeter: Readonly<Record<string, bigint>>,
): Promise<void> {
  for (const meter of KNOWN_METERS) {
    const unitCostMicro = unitCostByMeter[meter] ?? 0n;
    await prisma.costRate.upsert({
      where: { meter },
      create: { meter, unitCostMicro, currency: 'INR' },
      update: { unitCostMicro },
    });
  }
  for (const coupon of SEED_COUPONS) {
    const data = {
      description: coupon.description,
      discountType: coupon.discountType,
      discountValue: coupon.discountValue,
      currency: coupon.currency,
      isActive: true,
    };
    await prisma.coupon.upsert({
      where: { code: coupon.code },
      create: { code: coupon.code, ...data },
      update: data,
    });
  }
}
