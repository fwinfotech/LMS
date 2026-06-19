# Checklist: Requirements — Files & Media

**Feature ID:** `013-files-media`

> A quality gate, not a task list. Each item is checkable and traceable to a requirement, success
> criterion, or constitution article.

## Requirements coverage
- [x] Every functional requirement (FR-001…FR-012) has at least one acceptance scenario.
- [x] Every success criterion (SC-001…SC-008) is measurable; SC-002/003/005/006/007 are verified by
  domain + integration + invariant tests.
- [~] No [NEEDS CLARIFICATION] markers remain: per-type size limits + type allow-list resolved with sane
  defaults; FR-013 (derived assets) and FR-014 (consent gate) tracked as deferred follow-ups (018 / UI).

## Constitution compliance
- [x] Multi-tenancy (Art. IV): every asset carries `tenant_id`; all repo reads tenant-filtered; cross-org
  access refused (invariant test).
- [x] Security & authz (Art. V): resource-ownership check in the application layer; register route
  rate-limited (60/60s); signed URLs never logged.
- [~] Privacy/consent (Art. VI): consent-gating of personal-data uploads deferred to feature 018.
- [x] Async/events (Art. VII/XIV): state changes emitted via the transactional outbox in the state-write
  tx; single owner per event. *(Async scan job deferred — scan runs inline this slice.)*
- [x] API semantics (Art. X): typed errors 403/409/422; `/v1`; idempotent register via `intentKey` +
  unique `(tenant, intent_key)`.
- [x] Contract-first (Art. XI): routes exposed via `@nestjs/swagger`; `@repo/api-client` regenerable.
- [x] Clean/Hexagonal (Art. XII): pure domain aggregate; storage/verifier/scanner behind ports; thin
  controller; service free of HTTP/SQL/storage SDK.
- [~] Frontend/a11y (Art. XVI/XIX): shared upload UI component deferred (lands with 030/032).
- [x] Audit (Art. II/IX): upload-register and download-link-issue write append-only `AuditRecord`s.

## Tests (Art. XX)
- [x] Unit (domain/policy) present and passing — 5 cases.
- [x] Integration (repo/service/availability adapter) present and passing — 6 cases.
- [x] ≥1 safety-invariant test in `test:invariants:gate` — 2 cases (no-delivery-before-available;
  tenant/owner isolation).

## Gates
- [x] `pnpm turbo run typecheck lint build` green.
- [x] `pnpm test:integration` + `pnpm test:invariants:gate` green (merged at f104cff).
