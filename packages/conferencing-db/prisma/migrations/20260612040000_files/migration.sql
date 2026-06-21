-- CreateEnum
CREATE TYPE "FileLifecycleState" AS ENUM ('PENDING_UPLOAD', 'ACTIVE', 'QUARANTINED', 'EXPIRED_DELETED');

-- CreateEnum
CREATE TYPE "FileScanStatus" AS ENUM ('PENDING', 'PASSED', 'FAILED');

-- CreateEnum
CREATE TYPE "FileAccessCapability" AS ENUM ('VIEW', 'DOWNLOAD');

-- CreateEnum
CREATE TYPE "FileGrantSubjectType" AS ENUM ('ROLE', 'USER');

-- CreateEnum
CREATE TYPE "FileAccessEventType" AS ENUM ('UPLOADED', 'VERSION_ADDED', 'VIEWED', 'DOWNLOADED', 'ACCESS_GRANTED', 'ACCESS_REVOKED', 'QUARANTINED', 'EXPIRED', 'DELETED', 'ACCESS_DENIED', 'INTEGRITY_MISMATCH', 'UPLOAD_REJECTED');

-- CreateEnum
CREATE TYPE "FileDeletionReason" AS ENUM ('RETENTION_EXPIRY', 'FILE_EXPIRY');

-- CreateTable
CREATE TABLE "File" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "ownerActorType" "AuditActorType" NOT NULL,
    "ownerAccountId" TEXT,
    "ownerGuestId" TEXT,
    "displayName" TEXT NOT NULL,
    "declaredType" TEXT NOT NULL,
    "lifecycleState" "FileLifecycleState" NOT NULL DEFAULT 'PENDING_UPLOAD',
    "currentVersionId" TEXT,
    "expiresAt" TIMESTAMP(3),
    "retentionPolicyApplied" TEXT,
    "retentionDueAt" TIMESTAMP(3),
    "legalHold" BOOLEAN NOT NULL DEFAULT false,
    "deletedAt" TIMESTAMP(3),
    "deletionReason" "FileDeletionReason",
    "consentGateOutcome" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "File_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FileVersion" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "versionSequence" INTEGER NOT NULL,
    "createdByActorType" "AuditActorType" NOT NULL,
    "createdByAccountId" TEXT,
    "createdByGuestId" TEXT,
    "declaredType" TEXT NOT NULL,
    "sizeBytes" INTEGER,
    "storageBackend" TEXT,
    "storageKey" TEXT,
    "contentHash" TEXT,
    "integrityVerifiedAt" TIMESTAMP(3),
    "integrityMismatch" BOOLEAN NOT NULL DEFAULT false,
    "scanStatus" "FileScanStatus" NOT NULL DEFAULT 'PENDING',
    "scanCompletedAt" TIMESTAMP(3),
    "scanBackend" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "FileVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FileAccessGrant" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "subjectType" "FileGrantSubjectType" NOT NULL,
    "subjectRole" TEXT,
    "subjectAccountId" TEXT,
    "subjectGuestId" TEXT,
    "capability" "FileAccessCapability" NOT NULL,
    "grantedByActorType" "AuditActorType" NOT NULL,
    "grantedByAccountId" TEXT,
    "grantedByGuestId" TEXT,
    "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "revokedByAccountId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "FileAccessGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FileUploadAuthorization" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "versionSequence" INTEGER NOT NULL,
    "requestedByActorType" "AuditActorType" NOT NULL,
    "requestedByAccountId" TEXT,
    "requestedByGuestId" TEXT,
    "declaredType" TEXT NOT NULL,
    "declaredSize" INTEGER,
    "tokenHash" TEXT NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumed" BOOLEAN NOT NULL DEFAULT false,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "FileUploadAuthorization_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FileAccessEvent" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "fileVersionId" TEXT,
    "meetingId" TEXT NOT NULL,
    "eventType" "FileAccessEventType" NOT NULL,
    "actorType" "AuditActorType" NOT NULL,
    "actorAccountId" TEXT,
    "actorGuestId" TEXT,
    "actorRole" TEXT,
    "capability" "FileAccessCapability",
    "reason" TEXT,
    "versionSequence" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "FileAccessEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "File_organizationId_meetingId_createdAt_idx" ON "File"("organizationId", "meetingId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "File_organizationId_lifecycleState_idx" ON "File"("organizationId", "lifecycleState");

-- CreateIndex
CREATE INDEX "File_lifecycleState_retentionDueAt_idx" ON "File"("lifecycleState", "retentionDueAt");

-- CreateIndex
CREATE INDEX "File_lifecycleState_expiresAt_idx" ON "File"("lifecycleState", "expiresAt");

-- CreateIndex
CREATE INDEX "FileVersion_organizationId_fileId_versionSequence_idx" ON "FileVersion"("organizationId", "fileId", "versionSequence" DESC);

-- CreateIndex
CREATE INDEX "FileVersion_scanStatus_idx" ON "FileVersion"("scanStatus");

-- CreateIndex
CREATE UNIQUE INDEX "FileVersion_fileId_versionSequence_key" ON "FileVersion"("fileId", "versionSequence");

-- CreateIndex
CREATE INDEX "FileAccessGrant_organizationId_fileId_idx" ON "FileAccessGrant"("organizationId", "fileId");

-- CreateIndex
CREATE INDEX "FileAccessGrant_organizationId_subjectAccountId_idx" ON "FileAccessGrant"("organizationId", "subjectAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "FileAccessGrant_fileId_subjectType_subjectRole_subjectAccou_key" ON "FileAccessGrant"("fileId", "subjectType", "subjectRole", "subjectAccountId", "subjectGuestId", "capability");

-- CreateIndex
CREATE UNIQUE INDEX "FileUploadAuthorization_tokenHash_key" ON "FileUploadAuthorization"("tokenHash");

-- CreateIndex
CREATE INDEX "FileUploadAuthorization_organizationId_meetingId_issuedAt_idx" ON "FileUploadAuthorization"("organizationId", "meetingId", "issuedAt" DESC);

-- CreateIndex
CREATE INDEX "FileUploadAuthorization_expiresAt_idx" ON "FileUploadAuthorization"("expiresAt");

-- CreateIndex
CREATE INDEX "FileAccessEvent_organizationId_fileId_createdAt_idx" ON "FileAccessEvent"("organizationId", "fileId", "createdAt");

-- CreateIndex
CREATE INDEX "FileAccessEvent_organizationId_meetingId_createdAt_idx" ON "FileAccessEvent"("organizationId", "meetingId", "createdAt");

-- AddForeignKey
ALTER TABLE "File" ADD CONSTRAINT "File_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "File" ADD CONSTRAINT "File_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "Meeting"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FileVersion" ADD CONSTRAINT "FileVersion_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FileVersion" ADD CONSTRAINT "FileVersion_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "File"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FileAccessGrant" ADD CONSTRAINT "FileAccessGrant_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FileAccessGrant" ADD CONSTRAINT "FileAccessGrant_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "File"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FileUploadAuthorization" ADD CONSTRAINT "FileUploadAuthorization_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FileUploadAuthorization" ADD CONSTRAINT "FileUploadAuthorization_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "File"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FileAccessEvent" ADD CONSTRAINT "FileAccessEvent_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FileAccessEvent" ADD CONSTRAINT "FileAccessEvent_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "File"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- =============================================================================
-- Feature 010 — append-only / immutability enforcement (the identity/lobby/008/009
-- trigger precedent; noted in prisma/migrations-extra/append_only.sql). The access
-- trail is immutable evidence and a version's integrity proof cannot be re-written.
-- =============================================================================

-- "FileAccessEvent" — append-only: the file-access trail is immutable evidence
-- (FR-024/FR-025); refuse UPDATE and DELETE always.
CREATE OR REPLACE FUNCTION file_event_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only (feature 010): % refused', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS file_access_event_no_mutation ON "FileAccessEvent";
CREATE TRIGGER file_access_event_no_mutation BEFORE UPDATE OR DELETE ON "FileAccessEvent"
  FOR EACH ROW EXECUTE FUNCTION file_event_append_only();

-- "FileVersion" — the integrity proof is immutable once set (FR-018): contentHash
-- never re-written to a different value once set; integrityVerifiedAt never cleared;
-- integrityMismatch never reset true→false (cannot falsify a result to hide
-- tampering). The retention sweep legitimately NULLs storageKey/sizeBytes on the
-- ACTIVE→deleted transition (FR-020/FR-022) and the verify flow advances
-- integrityVerifiedAt + flips integrityMismatch false→true — both still succeed.
-- A never-finalized version (no contentHash) may be cleaned up (DELETE allowed).
CREATE OR REPLACE FUNCTION file_version_immutable_integrity() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."contentHash" IS NOT NULL THEN
      RAISE EXCEPTION 'FileVersion with a contentHash is append-only (feature 010): DELETE refused';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD."contentHash" IS NOT NULL
     AND NEW."contentHash" IS DISTINCT FROM OLD."contentHash" THEN
    RAISE EXCEPTION 'FileVersion contentHash is immutable (feature 010): UPDATE refused';
  END IF;
  IF OLD."integrityVerifiedAt" IS NOT NULL
     AND NEW."integrityVerifiedAt" IS NULL THEN
    RAISE EXCEPTION 'FileVersion integrityVerifiedAt cannot be cleared (feature 010): UPDATE refused';
  END IF;
  IF OLD."integrityMismatch" = TRUE AND NEW."integrityMismatch" = FALSE THEN
    RAISE EXCEPTION 'FileVersion integrityMismatch cannot be reset (feature 010): UPDATE refused';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS file_version_no_integrity_change ON "FileVersion";
CREATE TRIGGER file_version_no_integrity_change BEFORE UPDATE OR DELETE ON "FileVersion"
  FOR EACH ROW EXECUTE FUNCTION file_version_immutable_integrity();
