-- Feature 006 — chat & message history (data-model.md). Additive only.
-- Timestamp prefix sorts AFTER 005's 20260611150603_screen_share because
-- ChatChannel has a 1:1 FK to MediaSession (004) and ChatMessage/
-- ChatModerationEvent reuse the AuditActorType enum (001) — so a fresh
-- prisma migrate deploy applies them in dependency order (R14, Article XVI).

-- CreateEnum
CREATE TYPE "ChatAnnounceMode" AS ENUM ('HOST_ONLY', 'HOST_AND_ASSISTANT');

-- CreateEnum
CREATE TYPE "ChatMessageScope" AS ENUM ('ROOM', 'ANNOUNCEMENT', 'PRIVATE');

-- CreateEnum
CREATE TYPE "ChatMessageState" AS ENUM ('ACTIVE', 'TOMBSTONED');

-- CreateEnum
CREATE TYPE "ChatDeletionReason" AS ENUM ('RETENTION_EXPIRY', 'MODERATION', 'SELF', 'ADMIN_HARD');

-- CreateEnum
CREATE TYPE "ChatModerationEventType" AS ENUM ('MESSAGE_DELETED', 'RETENTION_DELETED', 'MESSAGE_PINNED', 'MESSAGE_UNPINNED', 'POLICY_CHANGED', 'ANNOUNCE_DENIED', 'PRIVATE_DENIED', 'DELETE_DENIED');

-- CreateTable
-- CreateTable
CREATE TABLE "ChatChannel" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "mediaSessionId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChatChannel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatPolicy" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "chatChannelId" TEXT NOT NULL,
    "announceMode" "ChatAnnounceMode" NOT NULL DEFAULT 'HOST_ONLY',
    "allowHostParticipantPrivate" BOOLEAN NOT NULL DEFAULT false,
    "allowAssistantParticipantPrivate" BOOLEAN NOT NULL DEFAULT false,
    "pinnedMessageId" TEXT,
    "pinnedByAccountId" TEXT,
    "pinnedAt" TIMESTAMP(3),
    "policyChangedByAccountId" TEXT,
    "policyChangedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChatPolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatMessage" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "chatChannelId" TEXT NOT NULL,
    "mediaSessionId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "scope" "ChatMessageScope" NOT NULL,
    "authorType" "AuditActorType" NOT NULL,
    "authorAccountId" TEXT,
    "authorGuestId" TEXT,
    "authorResolvedIdentityKey" TEXT NOT NULL,
    "authorDisplayName" TEXT NOT NULL,
    "authorRole" TEXT NOT NULL,
    "body" TEXT,
    "fileRef" TEXT,
    "state" "ChatMessageState" NOT NULL DEFAULT 'ACTIVE',
    "deletedAt" TIMESTAMP(3),
    "deletionReason" "ChatDeletionReason",
    "deletedByType" "AuditActorType",
    "deletedByAccountId" TEXT,
    "deletedByGuestId" TEXT,
    "legalHold" BOOLEAN NOT NULL DEFAULT false,
    "retentionDueAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "ChatMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatMessageRecipient" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "chatMessageId" TEXT NOT NULL,
    "recipientResolvedIdentityKey" TEXT NOT NULL,
    "recipientRole" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatMessageRecipient_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatModerationEvent" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "chatChannelId" TEXT NOT NULL,
    "mediaSessionId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "eventType" "ChatModerationEventType" NOT NULL,
    "actorType" "AuditActorType" NOT NULL,
    "actorAccountId" TEXT,
    "actorGuestId" TEXT,
    "targetMessageId" TEXT,
    "targetParticipantKey" TEXT,
    "reason" TEXT,
    "previousValue" JSONB,
    "newValue" JSONB,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatModerationEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex

-- CreateIndex
CREATE UNIQUE INDEX "ChatChannel_mediaSessionId_key" ON "ChatChannel"("mediaSessionId");

-- CreateIndex
CREATE INDEX "ChatChannel_organizationId_meetingId_idx" ON "ChatChannel"("organizationId", "meetingId");

-- CreateIndex
CREATE UNIQUE INDEX "ChatPolicy_chatChannelId_key" ON "ChatPolicy"("chatChannelId");

-- CreateIndex
CREATE UNIQUE INDEX "ChatPolicy_pinnedMessageId_key" ON "ChatPolicy"("pinnedMessageId");

-- CreateIndex
CREATE INDEX "ChatPolicy_organizationId_chatChannelId_idx" ON "ChatPolicy"("organizationId", "chatChannelId");

-- CreateIndex
CREATE INDEX "ChatMessage_organizationId_chatChannelId_createdAt_idx" ON "ChatMessage"("organizationId", "chatChannelId", "createdAt");

-- CreateIndex
CREATE INDEX "ChatMessage_organizationId_meetingId_createdAt_idx" ON "ChatMessage"("organizationId", "meetingId", "createdAt");

-- CreateIndex
CREATE INDEX "ChatMessage_scope_state_retentionDueAt_idx" ON "ChatMessage"("scope", "state", "retentionDueAt");

-- CreateIndex
CREATE INDEX "ChatMessage_chatChannelId_scope_createdAt_idx" ON "ChatMessage"("chatChannelId", "scope", "createdAt");

-- CreateIndex
CREATE INDEX "ChatMessageRecipient_organizationId_recipientResolvedIdenti_idx" ON "ChatMessageRecipient"("organizationId", "recipientResolvedIdentityKey");

-- CreateIndex
CREATE UNIQUE INDEX "ChatMessageRecipient_chatMessageId_recipientResolvedIdentit_key" ON "ChatMessageRecipient"("chatMessageId", "recipientResolvedIdentityKey");

-- CreateIndex
CREATE INDEX "ChatModerationEvent_organizationId_mediaSessionId_createdAt_idx" ON "ChatModerationEvent"("organizationId", "mediaSessionId", "createdAt");

-- CreateIndex
CREATE INDEX "ChatModerationEvent_organizationId_meetingId_createdAt_idx" ON "ChatModerationEvent"("organizationId", "meetingId", "createdAt");

-- CreateIndex
CREATE INDEX "ChatModerationEvent_chatChannelId_eventType_createdAt_idx" ON "ChatModerationEvent"("chatChannelId", "eventType", "createdAt");

-- AddForeignKey

-- AddForeignKey
ALTER TABLE "ChatChannel" ADD CONSTRAINT "ChatChannel_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatChannel" ADD CONSTRAINT "ChatChannel_mediaSessionId_fkey" FOREIGN KEY ("mediaSessionId") REFERENCES "MediaSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatPolicy" ADD CONSTRAINT "ChatPolicy_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatPolicy" ADD CONSTRAINT "ChatPolicy_chatChannelId_fkey" FOREIGN KEY ("chatChannelId") REFERENCES "ChatChannel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatPolicy" ADD CONSTRAINT "ChatPolicy_pinnedMessageId_fkey" FOREIGN KEY ("pinnedMessageId") REFERENCES "ChatMessage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_chatChannelId_fkey" FOREIGN KEY ("chatChannelId") REFERENCES "ChatChannel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMessageRecipient" ADD CONSTRAINT "ChatMessageRecipient_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMessageRecipient" ADD CONSTRAINT "ChatMessageRecipient_chatMessageId_fkey" FOREIGN KEY ("chatMessageId") REFERENCES "ChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatModerationEvent" ADD CONSTRAINT "ChatModerationEvent_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatModerationEvent" ADD CONSTRAINT "ChatModerationEvent_chatChannelId_fkey" FOREIGN KEY ("chatChannelId") REFERENCES "ChatChannel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

