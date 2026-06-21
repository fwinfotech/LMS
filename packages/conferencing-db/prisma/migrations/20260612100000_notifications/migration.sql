-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('EMAIL', 'SMS', 'PUSH');

-- CreateEnum
CREATE TYPE "NotificationKind" AS ENUM ('MEETING_REMINDER', 'MEETING_CANCELLED', 'MEETING_RESCHEDULED', 'SOMEONE_WAITING', 'RECORDING_STARTED', 'NO_SHOW_FOLLOW_UP', 'FEEDBACK_REQUEST', 'CERTIFICATE_READY', 'BILLING_TRIAL_CONVERTED', 'BILLING_TRIAL_LAPSED', 'BILLING_PAYMENT_FAILED', 'BILLING_PAYMENT_RECEIPT', 'BILLING_SUBSCRIPTION_CANCELLED');

-- CreateEnum
CREATE TYPE "NotificationDeliveryStatus" AS ENUM ('RENDERED', 'SENT', 'DEDUPED', 'SUPPRESSED', 'DELIVERED', 'BOUNCED', 'FAILED');

-- AlterEnum
ALTER TYPE "RetentionDataClass" ADD VALUE 'NOTIFICATION_LOG';

-- CreateTable
CREATE TABLE "NotificationTemplate" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "kind" "NotificationKind" NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'DEFAULT',
    "locale" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "updatedByAccountId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NotificationTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationLog" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "kind" "NotificationKind" NOT NULL,
    "channel" "NotificationChannel" NOT NULL DEFAULT 'EMAIL',
    "state" TEXT NOT NULL DEFAULT 'DEFAULT',
    "locale" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "sourceRef" TEXT NOT NULL,
    "recipientRef" TEXT NOT NULL,
    "recipientDisplayName" TEXT,
    "recipientAccountId" TEXT,
    "recipientGuestId" TEXT,
    "status" "NotificationDeliveryStatus" NOT NULL DEFAULT 'RENDERED',
    "renderedSubject" TEXT,
    "renderedBody" TEXT,
    "providerMessageId" TEXT,
    "lastWebhookAt" TIMESTAMP(3),
    "reason" TEXT,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NotificationLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "NotificationTemplate_organizationId_kind_idx" ON "NotificationTemplate"("organizationId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationTemplate_organizationId_kind_state_locale_key" ON "NotificationTemplate"("organizationId", "kind", "state", "locale");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationLog_dedupeKey_key" ON "NotificationLog"("dedupeKey");

-- CreateIndex
CREATE INDEX "NotificationLog_organizationId_kind_createdAt_idx" ON "NotificationLog"("organizationId", "kind", "createdAt");

-- CreateIndex
CREATE INDEX "NotificationLog_organizationId_status_idx" ON "NotificationLog"("organizationId", "status");

-- CreateIndex
CREATE INDEX "NotificationLog_providerMessageId_idx" ON "NotificationLog"("providerMessageId");

-- AddForeignKey
ALTER TABLE "NotificationTemplate" ADD CONSTRAINT "NotificationTemplate_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationLog" ADD CONSTRAINT "NotificationLog_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

