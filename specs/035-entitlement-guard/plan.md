# Implementation Plan: Entitlement Guard (Fail-Closed for Paid Content)

**Feature ID:** `035-entitlement-guard`
**Inputs:** `speckit-prompts/035-entitlement-guard/plan.md` · spec: `specs/035-entitlement-guard/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS). *(No UI in this slice — the deny-mode
  refusal is rendered by the existing 403 error envelope; learner/admin surfaces consume it later.)*
- **Primary Dependencies:** NestJS 11, Prisma 7 (`@prisma/adapter-pg`), `@nestjs/swagger`;
  `@repo/shared-kernel` (`ForbiddenError`/`DomainError` taxonomy, `Clock`); reuses the 008
  `EntitlementRegistry` (`auth/application/entitlement.registry.ts`) — the exact `resolver ? … : true`
  fallback this slice makes explicit/switchable — and the `ENTITLEMENT` port (`EntitlementPort`,
  `auth/auth.tokens.ts`) consulted by `EnrollmentsService` (015); reads the new course access-requirement
  via a `CourseAccessRequirementPort` over 011's `Course`; configuration via `AppConfigService`
  (`apps/api/src/config`) + the zod `envSchema`; structured logs via `nestjs-pino`
  (`observability/logger.config.ts`). No Redis, no BullMQ, no outbox in this slice.
- **Storage:** PostgreSQL — **one new column** `access_requirement` on the existing `course` table
  (`free` | `paid`, default `free`), owned by 011/courses. No new tables. No raw SQL, no hot path; the
  marking is read with the existing tenant-scoped course lookup.
- **Testing:** Vitest — unit (`resolveFallback(nodeEnv, override)` truth table; `EntitlementDecision`
  reason mapping), integration (deny-mode refuses enroll + content access of a `paid` course while a
  `free` course passes; allow-mode passes and emits exactly one fallback-grant signal; real provider
  present ⇒ guard defers, zero fallback grants), invariants-gate (cross-tenant: a `paid` course in org B
  is never granted to an org-A principal; deny-mode never silently allows a `paid` resource). Contract
  coverage via the shared OpenAPI emit (no new routes — the existing enroll 403 is re-coded).
- **Target Platform:** api (NestJS — a new internal capability module `modules/entitlement`, plus a
  one-column extension to `modules/courses` and the `course` Prisma model).
- **Project Type:** SpecKit "Web application" structure; this slice touches `apps/api` (+ a
  `packages/database` migration for the course column) only. No frontend.
- **Performance Goals:** entitlement decision p95 < 10 ms (one indexed course read already performed on
  the enroll/access path; no extra round-trip when the marking is fetched alongside the publish check);
  adds zero latency to free-course flows.
- **Constraints:** tenant isolation (IV) — every decision is scoped by `tenantId`; resource-scoped authz
  stays in the application layer (V); the guard contains **no payment/pricing logic** (delegates to the
  029 resolver); typed error 403 with a **distinct machine-readable code** (`ENTITLEMENT_UNAVAILABLE`,
  distinguishable from not-enrolled `404`/`FORBIDDEN` and not-authorized `403 FORBIDDEN`); localized
  message via the i18n boundary; `/v1`; no net-new PII, so no consent gate; the alarmable fallback-grant
  signal carries **no secrets/PII** (ids + classification only).
- **Scale/Scope:** one decision per enroll and per content-access check; fallback grants are rare-by-
  design (they only occur when no real provider is registered) and each emits exactly one signal — low
  volume, high alarm value.

## Constitution Check

- [x] Gate 1 (pre-research): no violations. The decision rule lives in the domain
      (`EntitlementDecision` + the pure `resolveFallback`), not in a controller; the use case
      (`EntitlementGuard.decide`) is pure (no HTTP/SQL/Redis); every decision carries `tenantId` (IV);
      authz stays in the application layer (V); the guard delegates to the 008 `EntitlementRegistry`
      rather than calling billing directly (XII — dependencies point inward; 029 fills the port via the
      existing registry, no call-site change, FR-006); typed error + stable code + localized message (X);
      the alarmable signal is a Pino structured log with zero PII (XIII); `/v1` unchanged; strict TS, no
      `any` (XVII). No outbox/event is added (no state change occurs — a decision is a read).
- [x] Gate 2 (post-design): re-checked. The single decision point (`EntitlementGuard`) is consulted by
      both enrollment (015) and content access (a new `EntitlementPort` consumer), satisfying FR-001.
      Deviations are scope choices, not violations, and are listed in Complexity Tracking: the
      access-requirement is a single column (not a pricing aggregate); the alarmable signal is a Pino log
      + an in-process counter port (no new metrics backend); deny-mode reuses the 403/`ForbiddenError`
      kind with a new code rather than a new HTTP status; no new HTTP routes are added (internal guard).
      Re-coding 015's existing `EntitlementDeniedError` to the new distinct code is the only behavioral
      change at a call site, and it is at the port boundary, not the controller (FR-006 preserved).

## Design notes

- **data-model.md:** value objects `AccessRequirement` (`free` | `paid`, default `free`) and
  `FallbackPolicy` (`allow` | `deny`); read model / decision object `EntitlementDecision`
  (`{ allowed, reason?, source }` where `source ∈ provider | fallback` and
  `reason ∈ entitlement_unavailable`); the pure rule `resolveFallback(nodeEnv, override?)` (default:
  `allow` in non-production, `deny` in production; operator-overridable). Invariants: a `free` resource is
  never constrained (decision is `allow` in both modes); deny-mode never silently allows a `paid`
  resource; every decision is tenant-scoped; a present provider suppresses all fallback grants. One Prisma
  change: `Course.accessRequirement` column. No events (a decision is a read; no state change).
- **contracts/:** **No new HTTP routes** — this is an internal guard. Documents the internal port/config/
  signal contracts: the `EntitlementGuard.decide(...)` decision point and `EntitlementPort` it backs; the
  `CourseAccessRequirementPort`; the `ENTITLEMENT_FALLBACK_POLICY` env var; the alarmable
  `entitlement.fallback_grant` signal. Notes the **re-coded** enroll error: 015's enroll still answers
  `403` but now with `ENTITLEMENT_UNAVAILABLE` in deny mode. `@repo/api-client` regenerated only for the
  changed error code on the existing enroll route (no new route).
- **application:** `EntitlementGuard` (the single decision point) — given `(tenantId, accountId,
  courseId)`: reads the course access-requirement; if `free` ⇒ `allow`; else consults the 008
  `EntitlementRegistry` — if a real provider is registered, defer entirely to it (no fallback); if not,
  apply the configured `FallbackPolicy`: `allow` ⇒ emit the alarmable `entitlement.fallback_grant` signal
  and allow; `deny` ⇒ refuse with `EntitlementUnavailableError`. `EntitlementGuard` implements the 008
  `EntitlementPort` so `EnrollmentsService` consults it unchanged via the rebound `ENTITLEMENT` token.
  No HTTP/SQL/cache in the service.
- **infrastructure:** `PrismaCourseAccessRequirement` (tenant-scoped read of `course.accessRequirement`);
  `RegistryProviderProbe` (asks the 008 `EntitlementRegistry` whether a real resolver is present and, if
  so, delegates to it); `PinoFallbackGrantSignal` implementing `FallbackGrantSignalPort` (a `warn`-level
  structured log `event: entitlement.fallback_grant` with `{ tenantId, courseId, accountId,
  accessRequirement }` and an injectable in-process `FallbackGrantCounter` the contract test asserts is
  incremented exactly once). The module **rebinds** 008's `ENTITLEMENT` provider to `EntitlementGuard`
  (replacing `DefaultEntitlementAdapter`) so both enrollment and content access flow through the guard.
- **presentation:** none of its own. The existing thin `EnrollmentsController` is unchanged; the new
  `EntitlementUnavailableError` maps to `403` with code `ENTITLEMENT_UNAVAILABLE` via the existing
  `domain-error.mapper` (kind `forbidden`), so the localized message and correlation id come for free.
- **frontend:** none in this slice. The deny-mode 403 envelope (stable code + localized message) is what
  later learner/checkout surfaces (029/030) render; no screen is built here.
- **observability:** one alarmable signal — Pino `warn` log `entitlement.fallback_grant` (no PII; ids +
  `accessRequirement` only), counted by `FallbackGrantCounter`. SLO/alarm: any non-zero rate of
  `entitlement.fallback_grant` in production indicates paid content granted for free (a mis-wired or
  not-yet-wired 029) and pages the operator. Decisions inherit the platform correlation-id logging.
- **quickstart.md:** mark a course `paid`; in deny mode (prod-like) prove enroll and content access are
  refused with `ENTITLEMENT_UNAVAILABLE` while a `free` course passes; flip to allow mode and prove access
  proceeds and exactly one `entitlement.fallback_grant` signal fires; register a real provider (as 029
  does) and prove the guard defers with zero fallback grants; prove a cross-tenant `paid` course is never
  granted.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Access-requirement is a single `course.access_requirement` column, not a pricing/product aggregate | The spec (Clarifications) fixes a *minimal* free/paid marking owned by 011, default free; 029 owns real pricing | A pricing aggregate now would duplicate 029's already-built `BillingProduct` and leak payment concerns into the guard (FR-008) |
| Alarmable signal = Pino `warn` log + in-process `FallbackGrantCounter` port (no new metrics backend) | The platform's observability primitive is `nestjs-pino` structured logs with redaction; there is no metrics-counter abstraction yet | Introducing an OTel metrics pipeline for one counter is out of scope; log-based alerting already satisfies "alarmable", and the counter port makes "exactly one signal" testable (SC-003) |
| Deny-mode reuses the `403`/`forbidden` kind with a **new** code `ENTITLEMENT_UNAVAILABLE` (no new HTTP status) | Art. X maps `forbidden → 403`; the requirement is a *distinct machine-readable code*, not a distinct status | A bespoke status would break the shared `domain-error.mapper`; the new code already distinguishes it from not-enrolled (`404`) and not-authorized (`FORBIDDEN`) (FR-004, SC-005) |
| No new HTTP routes; the guard is internal | FR-001 is "a single reusable decision point" consumed in-process by 015 and content access — not a public endpoint | A public "check entitlement" route exposes an internal decision with no consumer and risks drift from the in-process path |
| Re-code 015's `EntitlementDeniedError` to `EntitlementUnavailableError` rather than add a parallel path | 015 already consults the `ENTITLEMENT` port; rebinding it to the guard routes both surfaces through one decision with no call-site change (FR-006) | A second enrollment code path would violate FR-001 (one decision point) and risk the two diverging |
| No outbox/domain event | An entitlement decision is a read, not a state change; nothing downstream subscribes to "a decision was made" | Emitting an event with no owner/consumer adds outbox surface for no benefit (Art. XIV) |
| No Redis cache of the access-requirement or decision | The marking is read alongside the existing publish check; correctness must not depend on a cache (Art. VIII) | Premature; a TTL'd cache can be added if read volume demands it |
