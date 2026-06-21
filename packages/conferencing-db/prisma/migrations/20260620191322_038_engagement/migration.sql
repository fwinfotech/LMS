-- CreateEnum
CREATE TYPE "PollKind" AS ENUM ('POLL', 'QUIZ');

-- CreateEnum
CREATE TYPE "PollState" AS ENUM ('DRAFT', 'OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "QaQuestionState" AS ENUM ('OPEN', 'ANSWERED', 'DISMISSED');

-- CreateEnum
CREATE TYPE "ReactionKind" AS ENUM ('THUMBS_UP', 'HEART', 'CLAP', 'LAUGH', 'SURPRISED', 'CONFUSED');

-- CreateTable
CREATE TABLE "poll" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "mediaSessionId" TEXT NOT NULL,
    "kind" "PollKind" NOT NULL DEFAULT 'POLL',
    "state" "PollState" NOT NULL DEFAULT 'OPEN',
    "prompt" TEXT NOT NULL,
    "openedByAccountId" TEXT,
    "openedAt" TIMESTAMP(3),
    "closedByAccountId" TEXT,
    "closedAt" TIMESTAMP(3),
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "poll_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "poll_option" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "pollId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "isCorrect" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "poll_option_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "poll_vote" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "pollId" TEXT NOT NULL,
    "pollOptionId" TEXT NOT NULL,
    "voterResolvedIdentityKey" TEXT NOT NULL,
    "voterAccountId" TEXT,
    "voterGuestIdentityId" TEXT,
    "voterParticipantId" TEXT,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "poll_vote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qa_question" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "mediaSessionId" TEXT NOT NULL,
    "askerResolvedIdentityKey" TEXT NOT NULL,
    "askerAccountId" TEXT,
    "askerGuestIdentityId" TEXT,
    "askerParticipantId" TEXT,
    "body" TEXT NOT NULL,
    "state" "QaQuestionState" NOT NULL DEFAULT 'OPEN',
    "answerText" TEXT,
    "answeredByAccountId" TEXT,
    "answeredAt" TIMESTAMP(3),
    "dismissedByAccountId" TEXT,
    "dismissedAt" TIMESTAMP(3),
    "upvoteCount" INTEGER NOT NULL DEFAULT 0,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "qa_question_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qa_upvote" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "qaQuestionId" TEXT NOT NULL,
    "voterResolvedIdentityKey" TEXT NOT NULL,
    "voterAccountId" TEXT,
    "voterGuestIdentityId" TEXT,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "qa_upvote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reaction_window" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "mediaSessionId" TEXT NOT NULL,
    "reaction" "ReactionKind" NOT NULL,
    "windowStartedAt" TIMESTAMP(3) NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reaction_window_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "poll_organizationId_meetingId_state_createdAt_idx" ON "poll"("organizationId", "meetingId", "state", "createdAt");

-- CreateIndex
CREATE INDEX "poll_mediaSessionId_state_createdAt_idx" ON "poll"("mediaSessionId", "state", "createdAt");

-- CreateIndex
CREATE INDEX "poll_option_organizationId_pollId_ordinal_idx" ON "poll_option"("organizationId", "pollId", "ordinal");

-- CreateIndex
CREATE UNIQUE INDEX "poll_option_pollId_ordinal_key" ON "poll_option"("pollId", "ordinal");

-- CreateIndex
CREATE INDEX "poll_vote_organizationId_pollId_idx" ON "poll_vote"("organizationId", "pollId");

-- CreateIndex
CREATE INDEX "poll_vote_organizationId_pollOptionId_idx" ON "poll_vote"("organizationId", "pollOptionId");

-- CreateIndex
CREATE UNIQUE INDEX "poll_vote_pollId_voterResolvedIdentityKey_key" ON "poll_vote"("pollId", "voterResolvedIdentityKey");

-- CreateIndex
CREATE INDEX "qa_question_organizationId_meetingId_state_upvoteCount_idx" ON "qa_question"("organizationId", "meetingId", "state", "upvoteCount" DESC);

-- CreateIndex
CREATE INDEX "qa_question_mediaSessionId_state_createdAt_idx" ON "qa_question"("mediaSessionId", "state", "createdAt");

-- CreateIndex
CREATE INDEX "qa_upvote_organizationId_qaQuestionId_idx" ON "qa_upvote"("organizationId", "qaQuestionId");

-- CreateIndex
CREATE UNIQUE INDEX "qa_upvote_qaQuestionId_voterResolvedIdentityKey_key" ON "qa_upvote"("qaQuestionId", "voterResolvedIdentityKey");

-- CreateIndex
CREATE INDEX "reaction_window_organizationId_meetingId_windowStartedAt_idx" ON "reaction_window"("organizationId", "meetingId", "windowStartedAt");

-- CreateIndex
CREATE UNIQUE INDEX "reaction_window_mediaSessionId_reaction_windowStartedAt_key" ON "reaction_window"("mediaSessionId", "reaction", "windowStartedAt");

-- AddForeignKey
ALTER TABLE "poll" ADD CONSTRAINT "poll_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "poll_option" ADD CONSTRAINT "poll_option_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "poll_option" ADD CONSTRAINT "poll_option_pollId_fkey" FOREIGN KEY ("pollId") REFERENCES "poll"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "poll_vote" ADD CONSTRAINT "poll_vote_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "poll_vote" ADD CONSTRAINT "poll_vote_pollId_fkey" FOREIGN KEY ("pollId") REFERENCES "poll"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "poll_vote" ADD CONSTRAINT "poll_vote_pollOptionId_fkey" FOREIGN KEY ("pollOptionId") REFERENCES "poll_option"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_question" ADD CONSTRAINT "qa_question_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_upvote" ADD CONSTRAINT "qa_upvote_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_upvote" ADD CONSTRAINT "qa_upvote_qaQuestionId_fkey" FOREIGN KEY ("qaQuestionId") REFERENCES "qa_question"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reaction_window" ADD CONSTRAINT "reaction_window_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- =============================================================================
-- Feature 038 — in-session engagement. APPEND-ONLY at the DB level: poll_vote (one
-- immutable vote per identity per poll — the one-vote ledger) and qa_upvote (one
-- immutable upvote per identity per question — the upvote ledger). UPDATE/DELETE are
-- refused via the shared audit_append_only() function (the audit_event / hand_raise_event /
-- abuse_report_event precedent). poll, poll_option, qa_question, and reaction_window are
-- INTENTIONALLY MUTABLE (the poll/Q&A lifecycle via per-row CAS; the reaction_window count
-- via an atomic increment) so they get NO trigger. The @@unique(pollId,
-- voterResolvedIdentityKey) / @@unique(qaQuestionId, voterResolvedIdentityKey) constraints
-- (created above by Prisma) are the one-per-identity guard — a duplicate → P2002 → 409. The
-- to_regclass guards mirror migrations-extra/append_only.sql (the SOURCE OF TRUTH for
-- `prisma migrate deploy`). APPEND-ONLY: never edit a shipped statement.
-- =============================================================================
DO $$
BEGIN
  IF to_regclass('public.poll_vote') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS poll_vote_no_update ON poll_vote';
    EXECUTE 'CREATE TRIGGER poll_vote_no_update BEFORE UPDATE ON poll_vote
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS poll_vote_no_delete ON poll_vote';
    EXECUTE 'CREATE TRIGGER poll_vote_no_delete BEFORE DELETE ON poll_vote
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
  IF to_regclass('public.qa_upvote') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS qa_upvote_no_update ON qa_upvote';
    EXECUTE 'CREATE TRIGGER qa_upvote_no_update BEFORE UPDATE ON qa_upvote
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS qa_upvote_no_delete ON qa_upvote';
    EXECUTE 'CREATE TRIGGER qa_upvote_no_delete BEFORE DELETE ON qa_upvote
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
END $$;
