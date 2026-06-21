-- =============================================================================
-- migrations-extra/identity_constraints.sql
--
-- APPEND-ONLY mirror (Article XVI) of the raw SQL constraints that Prisma's
-- schema language cannot express, shipped by feature 001's migration
-- (prisma/migrations/20260610213819_identity_orgs_access/migration.sql).
-- Never edit or remove statements that have shipped; add new ones at the end.
-- =============================================================================

-- R2 / FR-008: at most one ACTIVE membership per account (MVP single-org rule).
CREATE UNIQUE INDEX "membership_one_active_per_account"
  ON "Membership"("accountId") WHERE "status" = 'ACTIVE';

-- FR-021: at most one live (PENDING) invitation per address per organization.
CREATE UNIQUE INDEX "invitation_one_pending_per_email_org"
  ON "Invitation"("organizationId", "email") WHERE "status" = 'PENDING';
