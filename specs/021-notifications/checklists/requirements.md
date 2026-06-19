# Checklist: requirements — Notifications

**Feature ID:** `021-notifications`

> A quality gate, not a task list. Each item is checkable and traceable to a requirement, success
> criterion, or constitution article. Scope = the **delivered in-app slice**; multi-channel/outbox/
> preferences/templates/suppression/announcement items are tracked as follow-ups (see spec.md).

## Requirements coverage
- [x] Every delivered functional requirement (FR-001..FR-007) has at least one acceptance scenario.
- [x] FR-008..FR-014 are explicitly marked *(follow-up — inferred)* and not claimed as delivered.
- [x] Every delivered success criterion (SC-001..SC-004) is verified by the integration/invariant test.
- [x] SC-005..SC-009 are tracked as follow-ups (apply once the multi-channel/outbox slice ships).
- [x] [NEEDS CLARIFICATION] markers (deliverability providers; announcement audience) are tracked and
  scoped to the follow-up, not the delivered slice.

## Constitution compliance
- [x] Multi-tenancy (Art. IV): every row carries `tenant_id`; every read/mutation filtered by tenant —
  no cross-tenant path (invariant-tested).
- [x] Security & authz (Art. V): all routes behind `JwtAuthGuard`; reads/mark-read scoped to the
  acting recipient (`accountId`); no PII in logs.
- [~] Privacy/consent (Art. VI): n/a for in-app (no contact-detail channel). **Follow-up** for
  email/push contact channels.
- [~] Async/events (Art. VII/XIV): n/a in this slice (synchronous in-app create; terminal consumer,
  emits no events). Single outbox subscriber is a **follow-up**.
- [x] API semantics (Art. X): routes under `/v1`; mutations return 204; inherits typed-error envelope +
  correlation IDs from 001. (No non-idempotent POST needing `Idempotency-Key` in this slice; list cap
  at 100 instead of cursor pagination — **follow-up**.)
- [x] Contract-first (Art. XI): routes carry OpenAPI tag `notifications`; `@repo/api-client` regenerated.
- [~] Clean/Hexagonal (Art. XII): domain CRUD-only; direct Prisma access inside the service is a
  recorded deviation (single-file thin slice) — see Complexity Tracking.
- [~] Frontend/a11y (Art. XVI/XIX): **none in this slice** (notification-center UI is a follow-up).
- [~] Audit (Art. II/IX): no sensitive mutating admin action in this slice (announcement/suppression are
  follow-ups); the recipient-isolation safety property is the audited invariant.

## Tests (Art. XX)
- [x] Integration (repo/SQL against local Postgres) present and passing: deliver/list/count/mark-read.
- [x] ≥1 safety-invariant test in `test:invariants:gate`: recipient + tenant isolation.
- [~] Unit (domain/use-cases): none standalone — no domain logic beyond CRUD (covered by integration).

## Gates
- [x] `pnpm turbo run typecheck lint build` green.
- [x] `pnpm test:integration` + `pnpm test:invariants:gate` green.
