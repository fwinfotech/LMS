-- =============================================================================
-- migrations-extra/lobby_constraints.sql
--
-- APPEND-ONLY mirror (Article XVI) of the raw SQL constraints that Prisma's
-- schema language cannot express, shipped by feature 003's migration
-- (prisma/migrations/20260611070649_lobby_admission/migration.sql).
-- Never edit or remove statements that have shipped; add new ones at the end.
-- =============================================================================

-- FR-004 (R7/R13): one LIVE queue entry per person per meeting. Terminal rows
-- (DENIED/LEFT) are historical and excluded, so a deny-then-return creates a
-- fresh row rather than colliding with the dead one.
CREATE UNIQUE INDEX "lobby_arrival_one_live_per_identity"
  ON "LobbyArrival" ("meetingId", "resolvedIdentityKey")
  WHERE "state" IN ('WAITING', 'ADMITTED');
