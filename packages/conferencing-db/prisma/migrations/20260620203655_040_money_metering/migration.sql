-- CreateEnum
CREATE TYPE "UsageMeter" AS ENUM ('SFU_PARTICIPANT_MINUTES', 'RECORDING_GB_STORED', 'AI_TRANSCRIPTION_TOKENS');

-- CreateEnum
CREATE TYPE "DunningStatus" AS ENUM ('RETRYING', 'RECOVERED', 'EXHAUSTED');

-- CreateEnum
CREATE TYPE "DiscountType" AS ENUM ('PERCENT', 'FIXED');

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "couponCode" TEXT,
ADD COLUMN     "discountMinor" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Plan" ADD COLUMN     "pricesByCurrency" JSONB;

-- CreateTable
CREATE TABLE "metered_usage" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "meter" "UsageMeter" NOT NULL,
    "periodKey" TEXT NOT NULL,
    "quantityMicro" BIGINT NOT NULL,
    "sourceRef" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "metered_usage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cogs_daily_fact" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "bucketDate" DATE NOT NULL,
    "meter" "UsageMeter" NOT NULL,
    "quantityMicro" BIGINT NOT NULL,
    "unitCostMicro" BIGINT NOT NULL,
    "costMinor" INTEGER NOT NULL,
    "refreshRunId" TEXT NOT NULL,
    "sourceHighWaterMark" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "cogs_daily_fact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dunning_schedule" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "status" "DunningStatus" NOT NULL DEFAULT 'RETRYING',
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "lastReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "dunning_schedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "coupon" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT,
    "discountType" "DiscountType" NOT NULL,
    "discountValue" INTEGER NOT NULL,
    "currency" TEXT,
    "maxRedemptions" INTEGER,
    "redeemedCount" INTEGER NOT NULL DEFAULT 0,
    "validFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "validUntil" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "coupon_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "coupon_redemption" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "couponId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "redeemedByAccountId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "coupon_redemption_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cost_rate" (
    "id" TEXT NOT NULL,
    "meter" "UsageMeter" NOT NULL,
    "unitCostMicro" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cost_rate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "metered_usage_organizationId_meter_periodKey_idx" ON "metered_usage"("organizationId", "meter", "periodKey");

-- CreateIndex
CREATE UNIQUE INDEX "metered_usage_organizationId_meter_periodKey_sourceRef_key" ON "metered_usage"("organizationId", "meter", "periodKey", "sourceRef");

-- CreateIndex
CREATE INDEX "cogs_daily_fact_organizationId_bucketDate_idx" ON "cogs_daily_fact"("organizationId", "bucketDate");

-- CreateIndex
CREATE UNIQUE INDEX "cogs_daily_fact_organizationId_bucketDate_meter_key" ON "cogs_daily_fact"("organizationId", "bucketDate", "meter");

-- CreateIndex
CREATE INDEX "dunning_schedule_status_nextAttemptAt_idx" ON "dunning_schedule"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "dunning_schedule_organizationId_status_idx" ON "dunning_schedule"("organizationId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "dunning_schedule_subscriptionId_status_key" ON "dunning_schedule"("subscriptionId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "coupon_code_key" ON "coupon"("code");

-- CreateIndex
CREATE INDEX "coupon_isActive_idx" ON "coupon"("isActive");

-- CreateIndex
CREATE INDEX "coupon_redemption_organizationId_code_idx" ON "coupon_redemption"("organizationId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "coupon_redemption_organizationId_couponId_key" ON "coupon_redemption"("organizationId", "couponId");

-- CreateIndex
CREATE UNIQUE INDEX "cost_rate_meter_key" ON "cost_rate"("meter");

-- AddForeignKey
ALTER TABLE "metered_usage" ADD CONSTRAINT "metered_usage_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cogs_daily_fact" ADD CONSTRAINT "cogs_daily_fact_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dunning_schedule" ADD CONSTRAINT "dunning_schedule_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dunning_schedule" ADD CONSTRAINT "dunning_schedule_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupon_redemption" ADD CONSTRAINT "coupon_redemption_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupon_redemption" ADD CONSTRAINT "coupon_redemption_couponId_fkey" FOREIGN KEY ("couponId") REFERENCES "coupon"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- =============================================================================
-- Feature 040 — monetization depth append-only ledgers. metered_usage (the
-- per-(org, meter, period, sourceRef) usage counter) and coupon_redemption (the
-- per-(org, coupon) redemption evidence) are APPEND-ONLY: a re-run upserts on the
-- idempotency @@unique (P2002 → no-op), and a recorded usage / redemption is
-- permanent evidence — UPDATE/DELETE are refused at the DB level via the shared
-- audit_append_only() function (the audit_event / poll_vote / interop_import_row
-- precedent). cogs_daily_fact (the DERIVED read-model the refresh recomputes),
-- dunning_schedule (the MUTABLE attempt/status state machine), coupon + cost_rate
-- (the MUTABLE platform catalogs) are INTENTIONALLY left without a trigger. The
-- SOURCE OF TRUTH is migrations-extra/append_only.sql; pasted here so `prisma
-- migrate deploy` reproduces it everywhere (Article XVI). No-op until the tables
-- exist; binds thereafter (to_regclass guard).
-- =============================================================================
DO $$
BEGIN
  IF to_regclass('public.metered_usage') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS metered_usage_no_update ON metered_usage';
    EXECUTE 'CREATE TRIGGER metered_usage_no_update BEFORE UPDATE ON metered_usage
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS metered_usage_no_delete ON metered_usage';
    EXECUTE 'CREATE TRIGGER metered_usage_no_delete BEFORE DELETE ON metered_usage
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
  IF to_regclass('public.coupon_redemption') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS coupon_redemption_no_update ON coupon_redemption';
    EXECUTE 'CREATE TRIGGER coupon_redemption_no_update BEFORE UPDATE ON coupon_redemption
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS coupon_redemption_no_delete ON coupon_redemption';
    EXECUTE 'CREATE TRIGGER coupon_redemption_no_delete BEFORE DELETE ON coupon_redemption
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
END $$;
