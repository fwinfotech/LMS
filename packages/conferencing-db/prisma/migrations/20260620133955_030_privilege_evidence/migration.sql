-- CreateEnum
CREATE TYPE "PrivilegeIntervalEventType" AS ENUM ('MARKED_OPEN', 'MARKED_CLOSED', 'RESOLVED_ON_END', 'REDACTION_APPLIED', 'REDACTION_FAILED', 'MARK_DENIED');

-- CreateEnum
CREATE TYPE "SealedSessionStatus" AS ENUM ('SEALED', 'UNSEALED');

-- CreateEnum
CREATE TYPE "SealedSessionAccessEventType" AS ENUM ('SEALED', 'UNSEALED', 'ACCESS_GRANTED', 'ACCESS_DENIED');

-- CreateTable
CREATE TABLE "recording_privilege_interval" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "mediaSessionId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "recordingId" TEXT,
    "label" TEXT,
    "reason" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "openedByAccountId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "recording_privilege_interval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "privilege_interval_event" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "intervalId" TEXT NOT NULL,
    "mediaSessionId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "eventType" "PrivilegeIntervalEventType" NOT NULL,
    "actorType" "AuditActorType" NOT NULL,
    "actorAccountId" TEXT,
    "actorGuestId" TEXT,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "privilege_interval_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sealed_session" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "mediaSessionId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "status" "SealedSessionStatus" NOT NULL DEFAULT 'SEALED',
    "sealedByAccountId" TEXT NOT NULL,
    "sealedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "unsealedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "sealed_session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sealed_session_access_event" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "sealedSessionId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "eventType" "SealedSessionAccessEventType" NOT NULL,
    "actorType" "AuditActorType" NOT NULL,
    "actorAccountId" TEXT,
    "actorGuestId" TEXT,
    "actorRole" TEXT,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "sealed_session_access_event_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "recording_privilege_interval_organizationId_mediaSessionId__idx" ON "recording_privilege_interval"("organizationId", "mediaSessionId", "startedAt");

-- CreateIndex
CREATE INDEX "recording_privilege_interval_organizationId_meetingId_start_idx" ON "recording_privilege_interval"("organizationId", "meetingId", "startedAt");

-- CreateIndex
CREATE INDEX "recording_privilege_interval_mediaSessionId_endedAt_idx" ON "recording_privilege_interval"("mediaSessionId", "endedAt");

-- CreateIndex
CREATE INDEX "privilege_interval_event_organizationId_mediaSessionId_crea_idx" ON "privilege_interval_event"("organizationId", "mediaSessionId", "createdAt");

-- CreateIndex
CREATE INDEX "privilege_interval_event_organizationId_meetingId_createdAt_idx" ON "privilege_interval_event"("organizationId", "meetingId", "createdAt");

-- CreateIndex
CREATE INDEX "privilege_interval_event_intervalId_eventType_createdAt_idx" ON "privilege_interval_event"("intervalId", "eventType", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "sealed_session_mediaSessionId_key" ON "sealed_session"("mediaSessionId");

-- CreateIndex
CREATE INDEX "sealed_session_organizationId_meetingId_idx" ON "sealed_session"("organizationId", "meetingId");

-- CreateIndex
CREATE INDEX "sealed_session_organizationId_status_idx" ON "sealed_session"("organizationId", "status");

-- CreateIndex
CREATE INDEX "sealed_session_access_event_organizationId_sealedSessionId__idx" ON "sealed_session_access_event"("organizationId", "sealedSessionId", "createdAt");

-- CreateIndex
CREATE INDEX "sealed_session_access_event_organizationId_meetingId_create_idx" ON "sealed_session_access_event"("organizationId", "meetingId", "createdAt");

-- AddForeignKey
ALTER TABLE "recording_privilege_interval" ADD CONSTRAINT "recording_privilege_interval_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recording_privilege_interval" ADD CONSTRAINT "recording_privilege_interval_mediaSessionId_fkey" FOREIGN KEY ("mediaSessionId") REFERENCES "MediaSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "privilege_interval_event" ADD CONSTRAINT "privilege_interval_event_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "privilege_interval_event" ADD CONSTRAINT "privilege_interval_event_intervalId_fkey" FOREIGN KEY ("intervalId") REFERENCES "recording_privilege_interval"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sealed_session" ADD CONSTRAINT "sealed_session_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sealed_session" ADD CONSTRAINT "sealed_session_mediaSessionId_fkey" FOREIGN KEY ("mediaSessionId") REFERENCES "MediaSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sealed_session_access_event" ADD CONSTRAINT "sealed_session_access_event_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sealed_session_access_event" ADD CONSTRAINT "sealed_session_access_event_sealedSessionId_fkey" FOREIGN KEY ("sealedSessionId") REFERENCES "sealed_session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- =============================================================================
-- Feature 030 — tele-law privilege & evidence. The two custody EVENT ledgers are
-- APPEND-ONLY: privilege_interval_event + sealed_session_access_event refuse ANY
-- UPDATE/DELETE (reuse audit_append_only()'s RAISE). recording_privilege_interval is
-- deliberately NOT triggered (endedAt is set ONCE on close by an app-level guarded CAS
-- — a legitimate UPDATE). sealed_session is likewise NOT triggered (SEALED↔UNSEALED
-- status lifecycle). Mirrored in migrations-extra/append_only.sql (the to_regclass-
-- guarded re-runnable block). audit_append_only() already exists (feature 009).
-- =============================================================================
DO $$
BEGIN
  IF to_regclass('public.privilege_interval_event') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS privilege_interval_event_no_update ON privilege_interval_event';
    EXECUTE 'CREATE TRIGGER privilege_interval_event_no_update BEFORE UPDATE ON privilege_interval_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS privilege_interval_event_no_delete ON privilege_interval_event';
    EXECUTE 'CREATE TRIGGER privilege_interval_event_no_delete BEFORE DELETE ON privilege_interval_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
  IF to_regclass('public.sealed_session_access_event') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS sealed_session_access_event_no_update ON sealed_session_access_event';
    EXECUTE 'CREATE TRIGGER sealed_session_access_event_no_update BEFORE UPDATE ON sealed_session_access_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS sealed_session_access_event_no_delete ON sealed_session_access_event';
    EXECUTE 'CREATE TRIGGER sealed_session_access_event_no_delete BEFORE DELETE ON sealed_session_access_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
END $$;
