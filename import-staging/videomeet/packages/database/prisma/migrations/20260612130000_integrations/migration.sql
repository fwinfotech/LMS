-- CreateEnum
CREATE TYPE "MachineCredentialKind" AS ENUM ('API_KEY', 'OAUTH_CLIENT');

-- CreateEnum
CREATE TYPE "MachineCredentialStatus" AS ENUM ('ACTIVE', 'ROTATED', 'REVOKED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "WebhookSubscriptionStatus" AS ENUM ('ENABLED', 'DISABLED');

-- CreateEnum
CREATE TYPE "WebhookDeliveryStatus" AS ENUM ('PENDING', 'RETRYING', 'DELIVERED', 'FAILED');

-- CreateEnum
CREATE TYPE "CalendarProvider" AS ENUM ('GOOGLE', 'MICROSOFT');

-- CreateEnum
CREATE TYPE "CalendarConnectionStatus" AS ENUM ('CONNECTED', 'DISCONNECTED');

-- CreateEnum
CREATE TYPE "CalendarMappingState" AS ENUM ('PENDING', 'SYNCED', 'REMOVED');

-- CreateEnum
CREATE TYPE "ConnectorKind" AS ENUM ('CRM', 'FILE_STORAGE');

-- CreateEnum
CREATE TYPE "ConnectorStatus" AS ENUM ('CONNECTED', 'DISCONNECTED');

-- CreateEnum
CREATE TYPE "InboundEventSource" AS ENUM ('CALENDAR', 'CONNECTOR');

-- CreateTable
CREATE TABLE "MachineCredential" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "kind" "MachineCredentialKind" NOT NULL,
    "status" "MachineCredentialStatus" NOT NULL DEFAULT 'ACTIVE',
    "label" TEXT NOT NULL,
    "keyId" TEXT NOT NULL,
    "secretHash" TEXT NOT NULL,
    "mappedRole" "OrgRole" NOT NULL,
    "permissionSubset" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "issuedByAccountId" TEXT NOT NULL,
    "lastUsedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "rotatedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MachineCredential_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebhookSubscription" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "status" "WebhookSubscriptionStatus" NOT NULL DEFAULT 'ENABLED',
    "url" TEXT NOT NULL,
    "eventTypes" TEXT[],
    "signingSecretEnc" TEXT NOT NULL,
    "createdByAccountId" TEXT NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WebhookSubscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebhookDelivery" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "WebhookDeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL,
    "lastResponseCode" INTEGER,
    "deliveredAt" TIMESTAMP(3),
    "failedAt" TIMESTAMP(3),
    "replayOfDeliveryId" TEXT,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WebhookDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebhookDeliveryAttempt" (
    "id" TEXT NOT NULL,
    "deliveryId" TEXT NOT NULL,
    "attemptNumber" INTEGER NOT NULL,
    "responseCode" INTEGER,
    "outcome" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WebhookDeliveryAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CalendarConnection" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "provider" "CalendarProvider" NOT NULL,
    "status" "CalendarConnectionStatus" NOT NULL DEFAULT 'CONNECTED',
    "accountLabel" TEXT,
    "inboundSecret" TEXT NOT NULL,
    "connectedByAccountId" TEXT NOT NULL,
    "disconnectedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CalendarConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CalendarSyncMapping" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "externalEventId" TEXT NOT NULL,
    "state" "CalendarMappingState" NOT NULL DEFAULT 'PENDING',
    "lastSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CalendarSyncMapping_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Connector" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "kind" "ConnectorKind" NOT NULL,
    "status" "ConnectorStatus" NOT NULL DEFAULT 'CONNECTED',
    "label" TEXT,
    "connectedByAccountId" TEXT NOT NULL,
    "disconnectedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Connector_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProcessedInboundEvent" (
    "id" TEXT NOT NULL,
    "source" "InboundEventSource" NOT NULL,
    "externalEventId" TEXT NOT NULL,
    "organizationId" TEXT,
    "correlationId" TEXT NOT NULL,
    "appliedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProcessedInboundEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MachineCredential_keyId_key" ON "MachineCredential"("keyId");

-- CreateIndex
CREATE INDEX "MachineCredential_organizationId_status_idx" ON "MachineCredential"("organizationId", "status");

-- CreateIndex
CREATE INDEX "MachineCredential_organizationId_kind_idx" ON "MachineCredential"("organizationId", "kind");

-- CreateIndex
CREATE INDEX "WebhookSubscription_organizationId_status_idx" ON "WebhookSubscription"("organizationId", "status");

-- CreateIndex
CREATE INDEX "WebhookDelivery_status_nextAttemptAt_idx" ON "WebhookDelivery"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "WebhookDelivery_organizationId_createdAt_idx" ON "WebhookDelivery"("organizationId", "createdAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "WebhookDelivery_subscriptionId_idempotencyKey_replayOfDeliv_key" ON "WebhookDelivery"("subscriptionId", "idempotencyKey", "replayOfDeliveryId");

-- CreateIndex
CREATE INDEX "WebhookDeliveryAttempt_deliveryId_attemptNumber_idx" ON "WebhookDeliveryAttempt"("deliveryId", "attemptNumber");

-- CreateIndex
CREATE INDEX "CalendarConnection_organizationId_provider_status_idx" ON "CalendarConnection"("organizationId", "provider", "status");

-- CreateIndex
CREATE INDEX "CalendarSyncMapping_organizationId_state_idx" ON "CalendarSyncMapping"("organizationId", "state");

-- CreateIndex
CREATE UNIQUE INDEX "CalendarSyncMapping_connectionId_meetingId_key" ON "CalendarSyncMapping"("connectionId", "meetingId");

-- CreateIndex
CREATE INDEX "Connector_organizationId_kind_status_idx" ON "Connector"("organizationId", "kind", "status");

-- CreateIndex
CREATE INDEX "ProcessedInboundEvent_organizationId_idx" ON "ProcessedInboundEvent"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "ProcessedInboundEvent_source_externalEventId_key" ON "ProcessedInboundEvent"("source", "externalEventId");

-- AddForeignKey
ALTER TABLE "MachineCredential" ADD CONSTRAINT "MachineCredential_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebhookSubscription" ADD CONSTRAINT "WebhookSubscription_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebhookDelivery" ADD CONSTRAINT "WebhookDelivery_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebhookDelivery" ADD CONSTRAINT "WebhookDelivery_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "WebhookSubscription"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebhookDeliveryAttempt" ADD CONSTRAINT "WebhookDeliveryAttempt_deliveryId_fkey" FOREIGN KEY ("deliveryId") REFERENCES "WebhookDelivery"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalendarConnection" ADD CONSTRAINT "CalendarConnection_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalendarSyncMapping" ADD CONSTRAINT "CalendarSyncMapping_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalendarSyncMapping" ADD CONSTRAINT "CalendarSyncMapping_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "CalendarConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Connector" ADD CONSTRAINT "Connector_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Feature 019 (Article XVI): partial unique index enforcing ONE CONNECTED
-- CalendarConnection per (organizationId, provider). Prisma cannot express a
-- partial unique index declaratively, so it lives in the migration SQL (the
-- migrations-extra pattern). A second CONNECTED connection → CALENDAR_ALREADY_CONNECTED.
CREATE UNIQUE INDEX "CalendarConnection_org_provider_connected_key"
  ON "CalendarConnection" ("organizationId", "provider")
  WHERE "status" = 'CONNECTED';
