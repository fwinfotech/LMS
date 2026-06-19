# Checklist: Requirements — Auth, Identity & Authorization

**Feature ID:** `008-auth-identity-authorization`

> A quality gate, not a task list. Each item is checkable and traceable to a requirement, success
> criterion, or constitution article.

## Requirements coverage
- [x] Every functional requirement (FR-xxx) has at least one acceptance scenario. *(FR-004/005 MFA and
  FR-018 impersonation are deferred; tracked as open clarifications, not shipped.)*
- [x] Every success criterion (SC-xxx) is measurable and verified by a test or live verification.
  (SC-002/003 latency targets are operational; SC-001/004/005/006/007/008 covered by tests.)
- [ ] No [NEEDS CLARIFICATION] markers remain — TRACKED: second-factor methods (FR-004), MFA enrollment/
  recovery codes (FR-005), impersonation role matrix (FR-018), exact idle/absolute session durations.

## Constitution compliance
- [x] Multi-tenancy (Art. IV): account/session/challenge carry `tenant_id`; unique email per tenant;
  no cross-tenant path (INV-1).
- [x] Security & authz (Art. V): resource-scoped checks in `PolicyService`; public flows rate-limited;
  refresh rotation + reuse-detection + server-side revocation; argon2id hashing; no secrets/PII in logs.
- [x] Privacy/consent (Art. VI): no new personal-data category introduced here (profile PII gated in
  010); login is enumeration-safe / timing-equalized.
- [x] Async/events (Art. VII/XIV): identity events emitted via the outbox in the state-change tx; single
  subscriber owns each event.
- [x] API semantics (Art. X): typed error codes + correlation IDs; pagination-ready session collection;
  `/v1`. *(Idempotency-Key not applied — single-use challenges + unique-email conflict provide dedup.)*
- [x] Contract-first (Art. XI): routes in the OpenAPI 3.1 doc; `@repo/api-client` regenerated.
- [x] Clean/Hexagonal (Art. XII): domain pure (no framework/SQL); infra behind ports; thin controllers.
- [ ] Frontend/a11y (Art. XVI/XIX): auth + admin UI **deferred to 030/031**.
- [x] Audit (Art. II/IX): role change and other sensitive identity events hash-chained, append-only.

## Tests (Art. XX)
- [x] Unit (domain/use-cases) present and passing — 13 domain unit tests.
- [x] Integration (repos/SQL/adapters) present and passing — 8 integration tests on local Postgres.
- [x] ≥1 safety-invariant test in `test:invariants:gate` — 3 invariant tests (tenant isolation +
  deny-without-authorized-role + reuse/revocation).

## Gates
- [x] `pnpm turbo run typecheck lint build` green.
- [x] `pnpm test:integration` + `pnpm test:invariants:gate` green; live-verified end-to-end over HTTP.
