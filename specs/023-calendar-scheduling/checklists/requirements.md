# Checklist: Requirements — Calendar & Scheduling

**Feature ID:** `023-calendar-scheduling`

> A quality gate, not a task list. Each item is checkable and traceable to a requirement, success
> criterion, or constitution article. Boxes reflect the delivered slice.

## Requirements coverage
- [x] Every delivered functional requirement (FR-001..006, 010, 011, 014) has at least one acceptance
  scenario (P1, P3 in `spec.md`).
- [x] Every delivered success criterion (SC-001, SC-002, SC-005, SC-006) is measurable and verified by the
  integration test (scoping, ICS, tenant isolation, visibility filtering).
- [ ] Deferred FRs (006a/007/008 reminders, 012 token feed) are tracked — marked [NEEDS CLARIFICATION] /
  "specified, not built" in `spec.md` and `tasks.md` Deferred. **Open gap.**

## Constitution compliance
- [x] Multi-tenancy (Art. IV): every read filters by `actor.tenantId`; no cross-tenant path. (INV-1)
- [x] Security & authz (Art. V): both routes `JwtAuthGuard`-protected; results enrollment-scoped; no PII in
  logs. Public token feed + rate-limiting deferred with the unbuilt token path.
- [ ] Privacy/consent (Art. VI): N/A for read-only deadline listing; reminder consent (021 preferences)
  deferred with the reminder pipeline. **Deferred.**
- [ ] Async/events (Art. VII/XIV): no async work in this slice (live read model). Idempotent reminder jobs,
  outbox projection, single subscriber — **deferred (specified, not built).**
- [x] API semantics (Art. X): `/v1` versioned; read-only (no `Idempotency-Key` needed); correlation IDs via
  global pipeline. Pagination/range filter on items deferred with that endpoint.
- [x] Contract-first (Art. XI): routes tagged `calendar` in OpenAPI 3.1; `@repo/api-client` regenerated.
- [x] Clean/Hexagonal (Art. XII): thin controller; logic in `CalendarService`; no domain rules leaked
  (read-only — direct Prisma accepted, see plan Complexity Tracking).
- [ ] Frontend/a11y (Art. XVI/XIX): web calendar screen **not built in this slice**. **Deferred.**
- [x] Audit (Art. II/IX): no sensitive mutations in this slice (read-only) — nothing to hash-chain.

## Tests (Art. XX)
- [x] Integration test (`calendar.invariant.test.ts`) present and passing against local Postgres
  (skips when `!hasTestDb`).
- [x] ≥1 safety-invariant covered: tenant isolation + enrollment scoping + visibility filtering (INV-1..3).
- [ ] Unit tests for ICS serialization / timezone projection and async reminder dedup tests — **deferred
  with the unbuilt pipeline.**

## Gates
- [x] `pnpm turbo run typecheck lint build` green.
- [x] `pnpm test:integration` + `pnpm test:invariants:gate` green.
