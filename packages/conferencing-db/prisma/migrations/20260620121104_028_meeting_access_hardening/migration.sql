-- CreateEnum
CREATE TYPE "MeetingHostGrantType" AS ENUM ('CO_HOST', 'PRIMARY_TRANSFER');

-- AlterTable
ALTER TABLE "JoinLink" ADD COLUMN     "bindingConsumedAt" TIMESTAMP(3),
ADD COLUMN     "bindingConsumedByIdentityKey" TEXT,
ADD COLUMN     "boundInviteeId" TEXT,
ADD COLUMN     "passcodeHash" TEXT,
ADD COLUMN     "reproofRequired" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "meeting_passcode" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "passcodeHash" TEXT NOT NULL,
    "setByAccountId" TEXT NOT NULL,
    "rotatedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "meeting_passcode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "meeting_invitee" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "occurrenceId" TEXT,
    "label" TEXT NOT NULL,
    "boundJoinLinkId" TEXT,
    "createdByAccountId" TEXT NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "meeting_invitee_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "meeting_host_grant" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "occurrenceId" TEXT,
    "granteeAccountId" TEXT,
    "granteeGuestIdentityKey" TEXT,
    "granteeResolvedIdentityKey" TEXT NOT NULL,
    "grantType" "MeetingHostGrantType" NOT NULL,
    "grantedByAccountId" TEXT NOT NULL,
    "supersededAt" TIMESTAMP(3),
    "supersededByGrantId" TEXT,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "meeting_host_grant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "processed_reproof" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "joinLinkId" TEXT NOT NULL,
    "resolvedIdentityKey" TEXT NOT NULL,
    "proofHash" TEXT NOT NULL,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "processed_reproof_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "meeting_passcode_meetingId_key" ON "meeting_passcode"("meetingId");

-- CreateIndex
CREATE INDEX "meeting_passcode_organizationId_meetingId_idx" ON "meeting_passcode"("organizationId", "meetingId");

-- CreateIndex
CREATE UNIQUE INDEX "meeting_invitee_boundJoinLinkId_key" ON "meeting_invitee"("boundJoinLinkId");

-- CreateIndex
CREATE INDEX "meeting_invitee_organizationId_meetingId_idx" ON "meeting_invitee"("organizationId", "meetingId");

-- CreateIndex
CREATE UNIQUE INDEX "meeting_invitee_meetingId_label_key" ON "meeting_invitee"("meetingId", "label");

-- CreateIndex
CREATE INDEX "meeting_host_grant_organizationId_meetingId_supersededAt_idx" ON "meeting_host_grant"("organizationId", "meetingId", "supersededAt");

-- CreateIndex
CREATE INDEX "meeting_host_grant_organizationId_meetingId_granteeResolved_idx" ON "meeting_host_grant"("organizationId", "meetingId", "granteeResolvedIdentityKey");

-- CreateIndex
CREATE INDEX "processed_reproof_organizationId_joinLinkId_idx" ON "processed_reproof"("organizationId", "joinLinkId");

-- CreateIndex
CREATE UNIQUE INDEX "processed_reproof_joinLinkId_resolvedIdentityKey_key" ON "processed_reproof"("joinLinkId", "resolvedIdentityKey");

-- CreateIndex
CREATE INDEX "JoinLink_boundInviteeId_idx" ON "JoinLink"("boundInviteeId");

-- AddForeignKey
ALTER TABLE "JoinLink" ADD CONSTRAINT "JoinLink_boundInviteeId_fkey" FOREIGN KEY ("boundInviteeId") REFERENCES "meeting_invitee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meeting_passcode" ADD CONSTRAINT "meeting_passcode_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meeting_invitee" ADD CONSTRAINT "meeting_invitee_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meeting_host_grant" ADD CONSTRAINT "meeting_host_grant_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "processed_reproof" ADD CONSTRAINT "processed_reproof_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "processed_reproof" ADD CONSTRAINT "processed_reproof_joinLinkId_fkey" FOREIGN KEY ("joinLinkId") REFERENCES "JoinLink"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- =============================================================================
-- Feature 028 — meeting access hardening append-only ledgers (the SOURCE OF TRUTH
-- lives in migrations-extra/append_only.sql and is pasted here so
-- `prisma migrate deploy` reproduces it everywhere — Article XVI, the
-- 009/010/013/027 precedent). APPEND-ONLY: never edit a shipped statement.
--
--   "meeting_host_grant" — the append-only in-call host-authority ledger (FR-005/
--     FR-006). A grant row is created and is ACTIVE while supersededAt IS NULL. The
--     ONLY permitted UPDATE is the EXACTLY-ONCE supersession stamp: an active row
--     (OLD.supersededAt IS NULL) being marked superseded (NEW.supersededAt set) with
--     EVERY OTHER column unchanged. Any other UPDATE (re-stamping a different value,
--     mutating the grantee/type/etc., or clearing supersededAt) and ALL DELETE are
--     refused — so a co-host/transfer grant can never be silently rewritten or removed
--     (tamper-evident, SC-003). Re-superseding an already-superseded grant → refused
--     (the 409 invalid-transition path is enforced in the app, this is the DB backstop).
--   "processed_reproof" — strictly append-only (reuse audit_append_only): the re-proof
--     idempotency ledger is never updated or deleted (FR-004).
-- =============================================================================
CREATE OR REPLACE FUNCTION meeting_host_grant_append_only() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'MeetingHostGrant is append-only (feature 028): DELETE refused';
  END IF;
  -- Permit ONLY the exactly-once supersession stamp on a currently-active row.
  IF OLD."supersededAt" IS NOT NULL THEN
    RAISE EXCEPTION 'MeetingHostGrant supersession is exactly-once (feature 028): UPDATE of an already-superseded grant refused';
  END IF;
  IF NEW."supersededAt" IS NULL THEN
    RAISE EXCEPTION 'MeetingHostGrant is immutable except the supersession stamp (feature 028): UPDATE refused';
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id"
     OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
     OR NEW."meetingId" IS DISTINCT FROM OLD."meetingId"
     OR NEW."occurrenceId" IS DISTINCT FROM OLD."occurrenceId"
     OR NEW."granteeAccountId" IS DISTINCT FROM OLD."granteeAccountId"
     OR NEW."granteeGuestIdentityKey" IS DISTINCT FROM OLD."granteeGuestIdentityKey"
     OR NEW."granteeResolvedIdentityKey" IS DISTINCT FROM OLD."granteeResolvedIdentityKey"
     OR NEW."grantType" IS DISTINCT FROM OLD."grantType"
     OR NEW."grantedByAccountId" IS DISTINCT FROM OLD."grantedByAccountId"
     OR NEW."correlationId" IS DISTINCT FROM OLD."correlationId"
     OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'MeetingHostGrant facts are immutable (feature 028): only the supersession stamp may change';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS meeting_host_grant_no_mutation ON "meeting_host_grant";
CREATE TRIGGER meeting_host_grant_no_mutation BEFORE UPDATE OR DELETE ON "meeting_host_grant"
  FOR EACH ROW EXECUTE FUNCTION meeting_host_grant_append_only();

DROP TRIGGER IF EXISTS processed_reproof_no_update ON "processed_reproof";
CREATE TRIGGER processed_reproof_no_update BEFORE UPDATE ON "processed_reproof"
  FOR EACH ROW EXECUTE FUNCTION audit_append_only();
DROP TRIGGER IF EXISTS processed_reproof_no_delete ON "processed_reproof";
CREATE TRIGGER processed_reproof_no_delete BEFORE DELETE ON "processed_reproof"
  FOR EACH ROW EXECUTE FUNCTION audit_append_only();
