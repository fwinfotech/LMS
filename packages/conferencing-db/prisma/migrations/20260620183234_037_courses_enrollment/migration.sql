-- CreateEnum
CREATE TYPE "CourseStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "CohortStatus" AS ENUM ('OPEN', 'COMPLETED');

-- CreateEnum
CREATE TYPE "EnrollmentStatus" AS ENUM ('ENROLLED', 'WAITLISTED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "CompletionOutcome" AS ENUM ('PASSED', 'FAILED');

-- CreateTable
CREATE TABLE "course" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "status" "CourseStatus" NOT NULL DEFAULT 'DRAFT',
    "creditValue" INTEGER NOT NULL DEFAULT 0,
    "completionRule" JSONB,
    "certificateExpiryDays" INTEGER,
    "createdByAccountId" TEXT NOT NULL,
    "publishedAt" TIMESTAMP(3),
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "course_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cohort" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "status" "CohortStatus" NOT NULL DEFAULT 'OPEN',
    "instructorAccountId" TEXT NOT NULL,
    "capacity" INTEGER NOT NULL,
    "waitlistEnabled" BOOLEAN NOT NULL DEFAULT false,
    "completionRule" JSONB,
    "completionFinalizedAt" TIMESTAMP(3),
    "createdByAccountId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "cohort_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cohort_session" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "cohortId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL DEFAULT 0,
    "createdByAccountId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "cohort_session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "enrollment" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "cohortId" TEXT NOT NULL,
    "resolvedIdentityKey" TEXT NOT NULL,
    "accountId" TEXT,
    "displayName" TEXT NOT NULL,
    "status" "EnrollmentStatus" NOT NULL DEFAULT 'ENROLLED',
    "waitlistPosition" INTEGER,
    "enrolledByAccountId" TEXT NOT NULL,
    "enrolledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "withdrawnAt" TIMESTAMP(3),
    "promotedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "enrollment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cohort_completion" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "cohortId" TEXT NOT NULL,
    "resolvedIdentityKey" TEXT NOT NULL,
    "accountId" TEXT,
    "displayName" TEXT NOT NULL,
    "outcome" "CompletionOutcome" NOT NULL,
    "derivation" JSONB NOT NULL,
    "creditValue" INTEGER NOT NULL DEFAULT 0,
    "grade" TEXT,
    "certificateExpiresAt" TIMESTAMP(3),
    "certificateId" TEXT,
    "finalizedByAccountId" TEXT NOT NULL,
    "finalizedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "cohort_completion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "course_organizationId_status_createdAt_idx" ON "course"("organizationId", "status", "createdAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "course_organizationId_slug_key" ON "course"("organizationId", "slug");

-- CreateIndex
CREATE INDEX "cohort_organizationId_courseId_createdAt_idx" ON "cohort"("organizationId", "courseId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "cohort_organizationId_instructorAccountId_status_idx" ON "cohort"("organizationId", "instructorAccountId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "cohort_organizationId_slug_key" ON "cohort"("organizationId", "slug");

-- CreateIndex
CREATE INDEX "cohort_session_organizationId_cohortId_sequence_idx" ON "cohort_session"("organizationId", "cohortId", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "cohort_session_cohortId_meetingId_key" ON "cohort_session"("cohortId", "meetingId");

-- CreateIndex
CREATE INDEX "enrollment_organizationId_cohortId_status_idx" ON "enrollment"("organizationId", "cohortId", "status");

-- CreateIndex
CREATE INDEX "enrollment_organizationId_cohortId_status_waitlistPosition_idx" ON "enrollment"("organizationId", "cohortId", "status", "waitlistPosition");

-- CreateIndex
CREATE INDEX "enrollment_accountId_idx" ON "enrollment"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "enrollment_cohortId_resolvedIdentityKey_key" ON "enrollment"("cohortId", "resolvedIdentityKey");

-- CreateIndex
CREATE UNIQUE INDEX "cohort_completion_certificateId_key" ON "cohort_completion"("certificateId");

-- CreateIndex
CREATE INDEX "cohort_completion_organizationId_cohortId_outcome_idx" ON "cohort_completion"("organizationId", "cohortId", "outcome");

-- CreateIndex
CREATE UNIQUE INDEX "cohort_completion_cohortId_resolvedIdentityKey_key" ON "cohort_completion"("cohortId", "resolvedIdentityKey");

-- AddForeignKey
ALTER TABLE "course" ADD CONSTRAINT "course_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cohort" ADD CONSTRAINT "cohort_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cohort" ADD CONSTRAINT "cohort_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "course"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cohort_session" ADD CONSTRAINT "cohort_session_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cohort_session" ADD CONSTRAINT "cohort_session_cohortId_fkey" FOREIGN KEY ("cohortId") REFERENCES "cohort"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollment" ADD CONSTRAINT "enrollment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollment" ADD CONSTRAINT "enrollment_cohortId_fkey" FOREIGN KEY ("cohortId") REFERENCES "cohort"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cohort_completion" ADD CONSTRAINT "cohort_completion_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cohort_completion" ADD CONSTRAINT "cohort_completion_cohortId_fkey" FOREIGN KEY ("cohortId") REFERENCES "cohort"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cohort_completion" ADD CONSTRAINT "cohort_completion_certificateId_fkey" FOREIGN KEY ("certificateId") REFERENCES "Certificate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- =============================================================================
-- Feature 037 — EDUCATION courses, cohorts & enrollment. The cohort_completion
-- ledger is the APPEND-ONLY, attendance-DERIVED, server-authoritative completion FACT (outcome
-- PASSED|FAILED + the PII-free derivation snapshot + credit/grade/expiry). It is column-level
-- immutable (the certificate_immutable_issuance() precedent, NOT strict audit_append_only): it
-- refuses ALL DELETE, and refuses any UPDATE that changes a completion FACT column (cohortId /
-- resolvedIdentityKey / outcome / derivation / creditValue / grade / finalizedAt — so a completion
-- can never be silently re-derived or reversed, FR-006). It PERMITS exactly ONE forward linkage —
-- setting certificateId from NULL to a value ONCE when a completion certificate is issued for a
-- PASSED completion (NO-CERTIFICATE-BEFORE-COMPLETION, FR-005; once set it can never change or
-- clear). Revocation lives on the linked 013 Certificate (whose issuance fact persists, FR-006).
-- NOTE: course / cohort / cohort_session / enrollment are MUTABLE (lifecycle / roster / waitlist)
-- and are deliberately NOT triggered. PII-free by construction (the typed courses-events.ts
-- builders + the row carry only ids / outcomes / counts / a credit value / a grade — NEVER a
-- learner's PII beyond a display-name label, NEVER a raw verify token). No-op until 037 has created
-- the table; binds thereafter (to_regclass guard). These statements are pasted into the generated
-- migration 20260620183234_037_courses_enrollment/migration.sql tail (Article XVI). APPEND-ONLY:
-- never edit a shipped statement.
-- =============================================================================
CREATE OR REPLACE FUNCTION cohort_completion_immutable_fact() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'CohortCompletion is append-only (feature 037): DELETE refused';
  END IF;
  IF NEW."cohortId" IS DISTINCT FROM OLD."cohortId"
     OR NEW."resolvedIdentityKey" IS DISTINCT FROM OLD."resolvedIdentityKey"
     OR NEW."outcome" IS DISTINCT FROM OLD."outcome"
     OR NEW."derivation" IS DISTINCT FROM OLD."derivation"
     OR NEW."creditValue" IS DISTINCT FROM OLD."creditValue"
     OR NEW."grade" IS DISTINCT FROM OLD."grade"
     OR NEW."finalizedAt" IS DISTINCT FROM OLD."finalizedAt" THEN
    RAISE EXCEPTION 'CohortCompletion facts are immutable (feature 037): UPDATE refused';
  END IF;
  -- The certificate linkage is a ONE-TIME forward set (NULL -> value); it can never change or clear.
  IF OLD."certificateId" IS NOT NULL
     AND NEW."certificateId" IS DISTINCT FROM OLD."certificateId" THEN
    RAISE EXCEPTION 'CohortCompletion certificateId is set once (feature 037): UPDATE refused';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$
BEGIN
  IF to_regclass('public.cohort_completion') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS cohort_completion_no_fact_change ON cohort_completion';
    EXECUTE 'CREATE TRIGGER cohort_completion_no_fact_change BEFORE UPDATE OR DELETE ON cohort_completion
             FOR EACH ROW EXECUTE FUNCTION cohort_completion_immutable_fact()';
  END IF;
END $$;
