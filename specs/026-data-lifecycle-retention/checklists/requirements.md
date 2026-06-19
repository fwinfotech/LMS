# Checklist: Requirements — Data Lifecycle & Retention

**Feature ID:** `026-data-lifecycle-retention`

> A quality gate, not a task list. Each item is checkable and traceable to a requirement, success
> criterion, or constitution article.

## Requirements coverage
- [x] Every functional requirement (FR-xxx) has at least one acceptance scenario.
  - FR-001/002/003 → P1; FR-004/005/006/007 → P2; FR-008/009 → P3; FR-010..014 → cross-cutting on
    P1–P3; FR-015..018 resolved in implementation (see spec notes).
- [x] Every success criterion (SC-xxx) is measurable and verified by a test.
  - SC-003 (window respected) + SC-004 (at-most-once) → INV-1; SC-006/SC-007 (audit preserved, no PII
    destroyed) → INV-2; SC-002/SC-005 partially manual (restore reuses 002 soft-delete; manifest shape
    asserted in offboarding integration).
- [x] No [NEEDS CLARIFICATION] markers remain — FR-015..018 resolved against the implementation and
  annotated.

## Constitution compliance
- [x] Multi-tenancy (Art. IV): offboarding scoped by `tenant_id` (org root by `id`); purge operates over
  the org's own soft-deleted rows; no cross-tenant path.
- [x] Security & authz (Art. V): `runPurge`/`offboardTenant` gated to `super_admin`; `policyView` gated
  to administrators (`canManageMembers`); all routes JWT-guarded; raw SQL uses a fixed table allow-list,
  never user input.
- [x] Privacy/consent (Art. VI): personal-data erasure delegated to feature 009's crypto-shred +
  pseudonymize; this feature never deletes audit/consent — append-only stores excluded from every purge.
- [ ] Async/events (Art. VII/XIV): purge is idempotent + resumable (batched `SKIP LOCKED`), but no
  outbox lifecycle events are emitted by this module today — documented follow-up.
- [x] API semantics (Art. X): typed 403 forbidden; `/v1`; machine-readable error envelope inherited from
  001. (Purge/offboarding are admin control actions; Idempotency-Key not currently required — noted.)
- [x] Contract-first (Art. XI): routes carry `@ApiTags('retention')`; OpenAPI emitted; `@repo/api-client`
  regenerated.
- [x] Clean/Hexagonal (Art. XII): policy is pure domain data + pure functions; service depends on ports
  (`Clock`, `AuditRecordPort`, `PolicyService`); raw SQL is the IX-sanctioned bulk/locking exception.
- [x] Frontend/a11y (Art. XVI/XIX): admin Retention policy view consumes `@repo/api-client` +
  design-system with i18n/light-dark/reduced-motion (delivered in feature 031).
- [x] Audit (Art. II/IX): `retention.purged` and `tenant.offboarded` written as append-only, hash-chained
  audit records; metadata carries counts/manifest only — no personal data.

## Tests (Art. XX)
- [x] Unit (domain/use-cases) present and passing — window evaluation + authz gating.
- [x] Integration (repos/SQL) present and passing — batched `SKIP LOCKED` purge + offboarding manifest
  against local Postgres.
- [x] ≥1 safety-invariant test in `test:invariants:gate` — `retention.invariant.test.ts` (INV-1/2/3).

## Gates
- [x] `pnpm turbo run typecheck lint build` green.
- [x] `pnpm test:integration` + `pnpm test:invariants:gate` green (merge 9751ef6).
