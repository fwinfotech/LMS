# Checklist: BOOTSTRAP — API Platform (Cross-Cutting Backend Foundation)

**Feature ID:** `001-api-platform`

> A quality gate, not a task list. This is a tech/foundation slice (no `spec.md`); items are traced to the
> plan's Technical Context, the constitution articles it satisfies, and the cross-cutting NFRs it implements.

## Requirements coverage
- [x] Technical Context fills all nine fields (Language, Dependencies, Storage, Testing, Target Platform,
  Project Type, Performance Goals, Constraints, Scale/Scope).
- [x] Every cross-cutting machine named in the plan exists in code (config, Redis, idempotency, rate-limit,
  audit port + interceptor, error mapper, envelope, `/v1` + min-client, validation pipe, health/readiness,
  OpenAPI + api-client gen).
- [x] No `[NEEDS CLARIFICATION]` markers remain. Inferred items (no separate `QuotaPort`; OTel/Sentry live
  wiring deferred) are flagged in plan/research.

## Constitution compliance
- [x] **Multi-tenancy (Art. IV):** tenant-context request primitives provided (`common/tenant`); idempotency
  + rate-limit keys are tenant/principal-scoped (full resolution policy lands in 006).
- [x] **Security & authz (Art. V):** rate-limit/quota covers unauthenticated paths; standard 429 headers; no
  secrets/PII in logs (Pino redaction); `@RequirePermission`-style guard stubs scaffolded.
- [x] **Privacy/consent (Art. VI):** `ConsentRequired` DomainError → typed 403 mapping ready for the 009/025
  consent gate; sanitized errors never leak PII.
- [x] **Async/events (Art. VII/XIV):** `EventPublisherPort` defined for outbox (adapter in 003); idempotency
  interceptor makes non-idempotent POSTs retry-safe.
- [x] **API semantics (Art. X):** machine-readable error codes + correlation IDs; `Idempotency-Key` on
  non-idempotent POSTs; pagination/filter/sort + response envelope; `/v1` prefix + min-client header check.
- [x] **Contract-first (Art. XI):** OpenAPI 3.1 base doc with reusable components; `@repo/api-client`
  generated (never hand-written) and wired into the build.
- [x] **Clean/Hexagonal (Art. XII):** domain pure in `@repo/shared-kernel`; cross-cutting ports are
  framework-free interfaces; adapters bind in `apps/api`.
- [x] **Strict TS (Art. XVII):** strict flags on; `apps/**` deviation (`verbatimModuleSyntax` +
  `exactOptionalPropertyTypes` off for NestJS DI) recorded in Complexity Tracking; `packages/**` fully strict.
- [x] **External boundaries (Art. XVIII):** Zod validates env at boot (fail-fast) and external payloads;
  class-validator used for internal DTOs.
- [x] **Observability (Art. XIII):** structured Pino logs with correlationId per line; OTel/Sentry scaffold;
  request-latency SLO signal; `/v1/health` + `/readiness`. (Live OTel/Sentry exporter wiring = follow-up.)
- [x] **Audit (Art. II/IX):** `AuditRecordPort` + audit interceptor in place (append-only hash-chained
  adapter realized in 025).

## Tests (Art. XX)
- [x] **Unit:** shared-kernel VOs / Result-Either / DomainError taxonomy / pagination / locale;
  DomainError→HTTP mapper; idempotency key.
- [x] **Integration:** idempotency dedup & replay; rate-limit token buckets (auth + unauth); audit
  interceptor capture to the port; ConfigModule fail-fast on bad env (ephemeral Redis).
- [x] **Contract:** OpenAPI emits envelope + Error + pagination components; `@repo/api-client` compiles and
  round-trips them; `/v1` + min-client header enforced.
- [x] **Async:** idempotency replay/dedup under retry & concurrency.
- [x] ≥1 safety-invariant scaffold in place (audit write contract, consent→403 mapping, no-leak filter).

## Gates
- [x] `pnpm turbo run typecheck lint build` green.
- [x] `pnpm test:integration` + `pnpm test:invariants:gate` green.
- [x] Slice committed on `001-api-platform` and merged to `main` (Art. XXI workflow).
