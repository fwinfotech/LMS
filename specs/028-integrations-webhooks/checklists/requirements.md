# Checklist: requirements — Integrations & Webhooks

**Feature ID:** `028-integrations-webhooks`

> A quality gate, not a task list. Each item is checkable and traceable to a requirement, success
> criterion, or constitution article.

## Requirements coverage
- [x] Every functional requirement (FR-001…FR-016) has at least one acceptance scenario or test.
- [x] Every success criterion (SC-001…SC-009) is measurable; SC-002/004/005/007/009 are verified by tests
  (retry→DLQ@5, forgery/replay rejection, revoke-denies, hash-only, tenant isolation).
- [ ] Open [NEEDS CLARIFICATION] tracked: launch event-type list; exact per-key/per-tenant rate ceilings;
  real DigiLocker/CRS verifier and supported document types (shipped as a stub port).

## Constitution compliance
- [x] Multi-tenancy (Art. IV): every integration record carries `tenant_id`; reads/deletes are tenant-
  filtered; cross-tenant delete is a no-op (INV-4).
- [x] Security & authz (Art. V): admin-only management via `canManageMembers`; public inbound route is
  rate-limited and authenticated by HMAC signature; secrets hashed (keys) / never re-shown; no secrets in
  logs.
- [ ] Privacy/consent (Art. VI): consent gate before PII verification is a documented requirement (FR-012);
  the shipped verifier is a stub, so the live consent check lands with the real adapter.
- [x] Async/events (Art. VII/XIV): outbound delivery is a durable, idempotent retry-safe queue with a DLQ
  (status `dead` after 5 attempts); integrations is the single owner of outbound fan-out.
- [x] API semantics (Art. X): typed errors (401 forged/stale, 403 non-admin); `/v1` versioned routes;
  inbound at-most-once dedup. *(Pagination on list routes and `Idempotency-Key` on management POSTs are
  thin/absent — tracked as follow-up. (inferred))*
- [ ] Contract-first (Art. XI): routes carry Swagger tags; OpenAPI doc + `@repo/api-client` regeneration
  to confirm.
- [x] Clean/Hexagonal (Art. XII): domain (signature, api-key) is pure; transport and verifier behind
  ports; thin controllers.
- [x] Frontend/a11y (Art. XVI/XIX): admin Integrations console consumes `@repo/api-client` +
  design-system, role-gated (delivered in 031).
- [ ] Audit (Art. II/IX): credential/verification actions audited via the 025 contract — wire-through to
  confirm. *(inferred)*

## Tests (Art. XX)
- [x] Unit (domain): `signature.test.ts`, `api-key.test.ts`.
- [x] Integration (service/SQL/queue): `integrations.integration.test.ts`.
- [x] ≥1 safety-invariant test in `test:invariants:gate`: `integrations.invariant.test.ts` (5 invariants).

## Gates
- [x] `pnpm turbo run typecheck lint build` green (merged b61ab50, gate-green per build log).
- [x] `pnpm test:integration` + `pnpm test:invariants:gate` green.
