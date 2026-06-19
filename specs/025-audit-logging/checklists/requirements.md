# Checklist: Requirements — Audit Logging

**Feature ID:** `025-audit-logging`

> A quality gate, not a task list. Each item is checkable and traceable to a requirement, success
> criterion, or constitution article.

## Requirements coverage
- [x] Every functional requirement (FR-001…FR-015) has at least one acceptance scenario (P1/P2/P3).
- [x] Every success criterion (SC-001…SC-007) is measurable; SC-001/002/003/005/006 are verified by the
  invariant + authz tests. SC-004 (4-step / 3 s over 1M) and SC-007 (≤50 ms p95) are design targets
  (covering index `(tenant_id, created_at)`; in-transaction advisory lock) — not load-tested in this
  slice (gap).
- [x] [NEEDS CLARIFICATION] markers are tracked: FR-013 (action catalogue), FR-014 (external anchoring
  cadence), FR-015 (per-field redaction), and the cross-org super-admin review allowance remain as
  documented follow-ups.

## Constitution compliance
- [x] Multi-tenancy (Art. IV): every read filters by `actor.tenantId`; entries carry `tenant_id`
  (nullable only for global-scope actions); no cross-tenant path.
- [x] Security & authz (Art. V): `AuditService` asserts the member-management capability before any read
  or verify; 403 otherwise. No public routes here.
- [x] Privacy/consent (Art. VI): review responses omit the detail `payload`; only references/descriptors
  returned. Erasure/retention preserve the audit trail (audit table never purged — 026).
- [x] Async/events (Art. VII/XIV): single-source recording via the audit-record port; audit is a
  terminal sink — it does not re-publish to the outbox.
- [x] API semantics (Art. X): `/v1` versioned routes; typed 403; correlation id captured per entry.
  (Cursor pagination is a follow-up — the read is capped at the most-recent entries.)
- [x] Contract-first (Art. XI): `GET /v1/audit` and `GET /v1/audit/verify` in OpenAPI (`@ApiTags`);
  `@repo/api-client` regenerated.
- [x] Clean/Hexagonal (Art. XII): domain hash-link rule pure; adapter behind the 001 `AuditRecordPort`;
  thin controller.
- [x] Frontend/a11y (Art. XVI/XIX): the admin review screen + chain-verify badge ship in 031 over the
  design system / `@repo/api-client` (out of scope for this backend slice).
- [x] Audit (Art. II/IX): entries are append-only and hash-chained; this feature is the chain owner.

## Tests (Art. XX)
- [x] Unit (domain hash-link rule) present via the invariant suite.
- [x] Integration (Prisma adapter against local Postgres — chain forms and verifies) present.
- [x] ≥1 safety-invariant test in `test:invariants:gate` (`audit-chain.invariant.test.ts` — append-only
  + chain verification).

## Gates
- [x] `pnpm turbo run typecheck lint build` green.
- [x] `pnpm test:integration` + `pnpm test:invariants:gate` green (merge 3794f53).
