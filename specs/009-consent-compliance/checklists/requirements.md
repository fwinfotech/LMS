# Checklist: Requirements — Consent & Compliance

**Feature ID:** `009-consent-compliance`

> A quality gate, not a task list. Each item is checkable and traceable to a requirement, success
> criterion, or constitution article.

## Requirements coverage
- [x] Every functional requirement (FR-001…FR-014) has at least one acceptance scenario (P1/P2/P3) or a
  recorded build-time decision.
- [x] Every success criterion (SC-001…SC-006) is measurable and verified by a test (append-only
  invariant, gate deny-when-absent, erasure-preserves-audit).
- [x] All source [NEEDS CLARIFICATION] markers resolved by locked decisions (gated purposes; validity
  defaults; erasure technique; legal bases; evidence shape). UI localization (FR-012) deferred to 030/031.

## Constitution compliance
- [x] Multi-tenancy (Art. IV): every consent/export/erasure/key row carries `tenant_id`; all reads
  tenant-filtered; no cross-tenant path.
- [x] Security & authz (Art. V): `JwtAuthGuard` + principal-scoped ownership (a subject acts only on its
  own records); write/data-rights routes rate-limited; no PII in logs.
- [x] Privacy/consent (Art. VI): protected flows gated via `@RequiresConsent`; export + erasure honored;
  erasure = crypto-shred key destruction + pseudonymize, never deletes audit/consent.
- [~] Async/events (Art. VII/XIV): export/erasure use cases are idempotent and retry-safe (in-flight
  coalescing; erasure once-per-subject resume); state changes recorded via append-only audit. Outbox +
  worker subscriber + DLQ are a documented follow-up (fulfilment currently inline).
- [x] API semantics (Art. X): machine-readable error codes (403 consent_required / 409 invalid-transition
  + subject-erased / 404 / 422); `/v1`. (Idempotency coalesced application-side — see plan deviations.)
- [x] Contract-first (Art. XI): routes in OpenAPI 3.1; `@repo/api-client` regenerated.
- [x] Clean/Hexagonal (Art. XII): domain pure (state/purpose/evidence/errors/ports); infra behind ports;
  use cases free of HTTP/SQL/Redis (clock + id-gen injected).
- [~] Frontend/a11y (Art. XVI/XIX): consent + data-rights UI deferred to features 030/031 (API returns
  stable keys + ISO-8601 timestamps for localized, timezone-correct rendering).
- [x] Audit (Art. II/IX): consent.granted/withdrawn + data_rights export/erasure write append-only,
  hash-chained `AuditRecord`s; `consent_record` UPDATE/DELETE blocked by DB trigger.

## Tests (Art. XX)
- [x] Unit (domain/use-cases) present and passing — `consent.domain.test.ts` (11 unit).
- [x] Integration (repos/SQL/jobs/adapters) present and passing — `consent.integration.test.ts`
  (9 integration).
- [x] ≥1 safety-invariant test in `test:invariants:gate` — `consent-ledger.invariant.test.ts`
  (3 invariant: append-only, deny-when-absent, erasure-preserves-audit).

## Gates
- [x] `pnpm turbo run typecheck lint build` green.
- [x] `pnpm test:integration` + `pnpm test:invariants:gate` green.
- [x] Adversarial review run before merge (fixed 1 critical + 2 high + medium issues).
