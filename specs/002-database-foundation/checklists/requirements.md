# Checklist: BOOTSTRAP — Database Foundation

**Feature ID:** `002-database-foundation`

> A quality gate, not a task list. This is a TECH-only foundation slice (no spec.md / no FR/SC); items
> map to constitution articles and the foundation's design goals.

## Foundation coverage
- [x] Schema conventions documented (`CONVENTIONS.md`) and referenced by later `/plan`s.
- [x] Append-only enforced in the DB for `audit_log` + `consent_record` (triggers, not app code).
- [x] Soft-delete is the default; base where-builders exclude deleted rows + provide an escape hatch.
- [x] Tenant scoping mandatory + passed explicitly from the application layer (never DB-inferred).
- [x] Read-replica routing with primary fallback; readiness `ping()`; SKIP LOCKED primitive shipped.
- [x] Idempotent seed (demo tenant) + reusable test harness exported via `./testing`.
- [x] No `[NEEDS CLARIFICATION]` markers remain.

## Constitution compliance
- [x] **Multi-tenancy (Art. IV):** `tenant_id` on tenant-scoped models; composite `(tenant_id, …)`
  indexes; `tenantScope` filters by tenant; no cross-tenant path.
- [x] **Security & authz (Art. V):** no secrets in code (connection string via env); raw SQL is
  parameterized; `selectForUpdateSkipLocked` table is allow-listed (no injection via identifier).
- [x] **Privacy/consent (Art. VI):** `consent_record` is append-only; safety-delay CHECK prevents
  back-dated purge; consent semantics owned by 009, foundation only guarantees immutability.
- [x] **Async/events (Art. VII/XIV):** `FOR UPDATE SKIP LOCKED` primitive provided for contention-safe,
  idempotent picking (consumed by 003/026). Redis is never persistence (Art. VIII — out of scope).
- [x] **API semantics (Art. X):** N/A — library, no HTTP surface. `/v1` + Idempotency-Key owned by apps.
- [x] **Contract-first (Art. XI):** N/A — no REST routes; `contracts/` documents the package's
  conventions-as-contract instead.
- [x] **Clean/Hexagonal (Art. XII):** pure where-builders; infra (Prisma/pg) behind small helpers;
  concrete repos compose the builders with a delegate per feature.
- [x] **Frontend/a11y (Art. XVI/XIX):** N/A — backend-only foundation, no UI.
- [x] **Audit (Art. II/IX):** `audit_log` is append-only at the DB; `hash`/`prev_hash` placeholders left
  for hash-chaining (025).
- [x] **Strict TS (Art. XVII):** compiles clean under strict mode, no `any`.

## Tests (Art. XX)
- [x] Unit: `base-repository.test.ts` (where-builders) present and passing.
- [x] Integration: `base-repo.integration.test.ts` (soft-delete + tenant isolation) present (DB-gated).
- [x] ≥1 safety-invariant test in `test:invariants:gate`: `append-only.invariant.test.ts`
  (INV-1..4 — UPDATE/DELETE rejection on `audit_log`/`consent_record` + safety-delay CHECK).

## Gates
- [x] `pnpm turbo run typecheck lint build` green.
- [x] `pnpm test:integration` + `pnpm test:invariants:gate` green (verified against local Postgres;
  suites skip without `TEST_DATABASE_URL`).
