# Checklist: Requirements — Catalog Search

**Feature ID:** `014-catalog-search`

> A quality gate, not a task list. Each item is checkable and traceable to a requirement, success
> criterion, or constitution article. Items marked *(follow-up)* track vision requirements deferred past
> the P1 slice; they are tracked, not silently dropped.

## Requirements coverage
- [x] Every built functional requirement (FR-001/003/004/005-keyword/006/008/009) has acceptance via the
  P1 user story and at least one integration or invariant test.
- [x] Every built success criterion (SC-002/003 = tenant + draft isolation; SC-005 = 3-action discovery)
  is verified by a test or the route shape.
- [ ] *(follow-up)* SC-001/SC-006 (search p95 < 1 s; serve while indexing lags) — held trivially by the
  read-live adapter; to be load-verified when the dedicated engine lands.
- [ ] *(follow-up)* FR-002/010/011 + SC-004/007 (async idempotent retryable indexing) — tracked for the
  future outbox-driven indexer.
- [ ] *(follow-up)* FR-007/012 + SC-008 (fuzzy/typo + per-language ranking) — tracked for the dedicated
  engine; case-insensitive substring match ships today.
- [ ] *(follow-up)* FR-013/014 (per-person rate limiting; people-search consent gate) — tracked.
- [ ] [NEEDS CLARIFICATION] FR-012 launch language set (English + Hindi only vs. more) — tracked, not yet
  resolved.

## Constitution compliance
- [x] Multi-tenancy (Art. IV): every query filtered by `actor.tenantId`; no cross-tenant path. (INV-1)
- [x] Security & authz (Art. V): learners see only published, non-deleted courses; route behind
  `JwtAuthGuard`. (INV-2) *(per-person rate limiting is a follow-up.)*
- [n/a] Privacy/consent (Art. VI): no personal-data results in this slice (courses only); people-search
  consent gate is a follow-up.
- [n/a] Async/events (Art. VII/XIV): no jobs/outbox in this read-only slice; the async indexer (single
  owner, idempotent, DLQ) is a documented follow-up.
- [x] API semantics (Art. X): typed-error envelope + correlation IDs (inherited from 001); pagination
  (`page`/`limit`/`total`) + keyword filter + stable sort; `/v1`. No `Idempotency-Key` (read-only).
- [x] Contract-first (Art. XI): `GET /v1/catalog/courses` in the OpenAPI 3.1 doc; `@repo/api-client`
  regenerated.
- [x] Clean/Hexagonal (Art. XII): `SearchPort` in the domain; `PostgresSearchAdapter` in infra; thin
  controller; use case free of SQL/HTTP (Art. III).
- [x] Frontend/a11y (Art. XVI/XIX): catalogue search UI consumes `@repo/api-client` +
  `@repo/design-tokens`/`ui-web` via TanStack Query (delivered with 030/035); i18n, WCAG, light/dark,
  reduced-motion.
- [n/a] Audit (Art. II/IX): no sensitive mutation in this slice; sensitive admin people-search auditing
  is a follow-up.

## Tests (Art. XX)
- [x] Unit (domain/use-cases): logic is thin; behavior exercised by integration. *(Dedicated query-builder
  unit tests are a follow-up with the engine adapter.)*
- [x] Integration (`catalog.integration.test.ts`): published-only, keyword filter, tenant scope against
  local Postgres.
- [x] ≥1 safety-invariant test in `test:invariants:gate`: `catalog-visibility.invariant.test.ts`
  (drafts never listed + no cross-organization leakage).

## Gates
- [x] `pnpm turbo run typecheck lint build` green.
- [x] `pnpm test:integration` + `pnpm test:invariants:gate` green (merged 19c63d9).
