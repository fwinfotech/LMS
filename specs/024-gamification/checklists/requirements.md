# Checklist: Requirements — Gamification

**Feature ID:** `024-gamification`

> A quality gate, not a task list. Each item is checkable and traceable to a requirement, success
> criterion, or constitution article.

## Requirements coverage
- [x] Every functional requirement (FR-xxx) has at least one acceptance scenario or is explicitly
      deferred (FR-001…FR-010, FR-015 covered; FR-011…FR-014 marked [NEEDS CLARIFICATION]/deferred).
- [x] Every success criterion (SC-xxx) is measurable; SC-002/SC-003/SC-004/SC-005 are verified by the
      idempotency + determinism + cross-org integration/invariant tests. SC-001/SC-006 (latency/off-path)
      depend on the deferred worker subscriber and are design-level pending that wiring.
- [ ] No [NEEDS CLARIFICATION] markers remain — tracked: streak window (FR-011), standings
      periods/scoring + opt-out (FR-012), badge authoring (FR-013), revoked-milestone reconciliation
      (FR-014). All deferred by design.

## Constitution compliance
- [x] Multi-tenancy (Art. IV): every award carries `tenant_id`; summary + leaderboard tenant-filtered;
      cross-org isolation asserted by test (INV-2).
- [x] Security & authz (Art. V): both routes behind `JwtAuthGuard`; reads scoped to the authenticated
      principal (own summary, own-org leaderboard); no PII in logs. No public routes (no rate-limit needed).
- [N/A] Privacy/consent (Art. VI): no new personal-data collection beyond identifiers already governed
      by 008/010; no consent gate introduced in this slice.
- [~] Async/events (Art. VII/XIV): award is idempotent (DB unique key, retry-safe). The single-subscriber
      outbox wiring over 016/020 events is exported-but-not-yet-wired — documented follow-up (T061).
- [x] API semantics (Art. X): `/v1`; reads only so no `Idempotency-Key` / non-idempotent POST. Pagination
      not applicable to the fixed top-20 leaderboard / single-learner summary in this slice.
- [~] Contract-first (Art. XI): routes carry `@ApiTags`/OpenAPI metadata; regenerate `@repo/api-client`
      when surfaced to a frontend (no UI consumer in this slice).
- [x] Clean/Hexagonal (Art. XII): thin controller; deterministic award logic in the service; Prisma access
      isolated. (Single-file module per the small-module pattern; full port/adapter split is light here.)
- [N/A] Frontend/a11y (Art. XVI/XIX): no UI shipped in this backend slice (deferred to dashboard surfaces).
- [N/A] Audit (Art. II/IX): no admin/sensitive mutation in this slice (no manual award/revocation or
      standings-enablement shipped); add hash-chained audit when those land.

## Tests (Art. XX)
- [x] Unit/integration (use-cases/repos): award idempotency, summary totals, leaderboard ranking —
      `gamification.invariant.test.ts` (skipped without `TEST_DATABASE_URL`).
- [x] Integration against local Postgres present and passing.
- [x] ≥1 safety-invariant test in `test:invariants:gate`: at-most-once award (INV-1) + cross-org
      isolation (INV-2).

## Gates
- [x] `pnpm turbo run typecheck lint build` green (merged gate-green, per build progress).
- [x] `pnpm test:integration` + `pnpm test:invariants:gate` green.
