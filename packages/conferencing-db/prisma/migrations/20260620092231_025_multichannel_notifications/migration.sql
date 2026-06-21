-- AlterEnum
ALTER TYPE "NotificationChannel" ADD VALUE 'WHATSAPP';

-- CreateTable
CREATE TABLE "RecipientContact" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "accountId" TEXT,
    "guestIdentityId" TEXT,
    "resolvedIdentityKey" TEXT NOT NULL,
    "phoneE164" TEXT,
    "whatsappE164" TEXT,
    "optInSms" BOOLEAN NOT NULL DEFAULT false,
    "optInWhatsapp" BOOLEAN NOT NULL DEFAULT false,
    "capturedByAccountId" TEXT NOT NULL,
    "erasedAt" TIMESTAMP(3),
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RecipientContact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrgChannelPolicy" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "channelsByKind" JSONB NOT NULL DEFAULT '{}',
    "createdByAccountId" TEXT NOT NULL,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrgChannelPolicy_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RecipientContact_organizationId_idx" ON "RecipientContact"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "RecipientContact_organizationId_resolvedIdentityKey_key" ON "RecipientContact"("organizationId", "resolvedIdentityKey");

-- CreateIndex
CREATE UNIQUE INDEX "OrgChannelPolicy_organizationId_key" ON "OrgChannelPolicy"("organizationId");

-- AddForeignKey
ALTER TABLE "RecipientContact" ADD CONSTRAINT "RecipientContact_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrgChannelPolicy" ADD CONSTRAINT "OrgChannelPolicy_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
