# Research: Entitlement Guard (Fail-Closed for Paid Content)

**Feature ID:** `035-entitlement-guard`

Brief record of the key decisions made building the slice, and the alternatives weighed. The central
finding is that 008 already ships the exact indirection point this slice hardens
(`EntitlementRegistry`), and 029 (billing) already registers a real resolver into it — so this slice's
job is to make the registry's *fallback* (the `resolver ? … : true` branch) explicit, switchable, and
observable, behind the same `EntitlementPort` the call sites already consult.

## Decisions

### D1 — The single decision point is `EntitlementGuard`, bound to the existing 008 `ENTITLEMENT` port
008 defines `EntitlementPort` (`auth/auth.tokens.ts` token `ENTITLEMENT`,
`auth/domain/ports.ts`), backed today by `DefaultEntitlementAdapter`, which delegates to
`EntitlementRegistry`. `EnrollmentsService` already injects `@Inject(ENTITLEMENT)` and calls
`this.entitlement.isAllowed(tenantId, learner, courseId)`. **Chosen:** introduce
`EntitlementGuard` (a new `modules/entitlement` capability) that *implements* `EntitlementPort`, and
**rebind** the `ENTITLEMENT` provider to it. **Alternative:** a brand-new port consulted in parallel.
**Why:** rebinding the existing port means both enrollment (015) and the new content-access consumer
flow through one decision with **no call-site change** (FR-001, FR-006); a parallel port would create a
second decision path that could diverge.

### D2 — Provider-present detection delegates to the 008 `EntitlementRegistry`, not to billing directly
The registry already exposes `isAllowed(tenant, account, resource)` returning the real resolver's answer
when `register(...)` has been called (029's `BillingModule.onModuleInit`) and `true` otherwise.
**Chosen:** the guard asks the registry whether a real resolver is present (a small additive
`hasProvider()` accessor) and, if so, **defers entirely** to `registry.isAllowed(...)`; the fallback is
only reached when no resolver is registered. **Alternative:** the guard imports `BillingEntitlementService`
directly. **Why:** importing billing inverts the layering (auth/enrollments must not depend on billing,
Art. XII); the registry is the established inversion seam 029 already fills, so 029 needs **no change**
and the guard contains **no payment logic** (FR-008).

### D3 — Access-requirement is a minimal `free | paid` column on `course`, owned by 011
The Clarifications fix the marking as "a minimal access-requirement attribute on the course (owned by
011), defaulting to free; 029 later enriches it." `Course` today has `metadata Json` but no typed
marking. **Chosen:** add `access_requirement` (`free` default `paid` allowed) as a first-class column on
the `course` table, exposed via a `CourseAccessRequirementPort` read. **Alternative:** stash it inside
`course.metadata` JSON, or derive it from 029's `BillingProduct`. **Why:** a typed column is queryable,
indexable, and migration-tracked, and keeps the marking authoritative in 011 (the spec's owner) rather
than coupling the guard to 029's already-built pricing table; deriving from `BillingProduct` would make a
course "paid" only once priced, defeating the interim fail-closed goal.

### D4 — Fallback default is environment-driven: allow in non-prod, deny in prod, operator-overridable
Mandated by Clarifications. **Chosen:** a pure `resolveFallback(nodeEnv, override?)`:
`override ?? (nodeEnv === 'production' ? 'deny' : 'allow')`, where `override` comes from
`ENTITLEMENT_FALLBACK_POLICY` (`allow` | `deny`, optional) validated in the zod `envSchema` and read via
`AppConfigService`. **Alternative:** a single hard-coded default, or a per-tenant DB setting.
**Why:** production fails closed automatically (paid content is never silently free) while local/dev keeps
today's allow behavior (FR-003), matching the existing `AppConfigService.isProduction` convention; a
per-tenant DB toggle is more machinery than the spec asks for and is deferred.

### D5 — Deny mode raises `EntitlementUnavailableError` → 403 with a distinct code
**Chosen:** a new domain error `EntitlementUnavailableError extends ForbiddenError` with stable code
`ENTITLEMENT_UNAVAILABLE`, mapped by the existing `domain-error.mapper` (kind `forbidden → 403`) and
localized at the i18n boundary. 015's current `EntitlementDeniedError` is **re-coded** to this so its
enroll refusal carries the distinct code. **Alternative:** reuse the generic `FORBIDDEN` code, or invent a
new HTTP status. **Why:** SC-005 requires the refusal be distinguishable from "not enrolled" (`404`) and
"not authorized" (generic `403 FORBIDDEN`); a new *code* (not a new status) achieves that without breaking
the shared mapper. The message is honest ("purchasing isn't available yet"), not "access denied".

### D6 — The alarmable signal is a Pino `warn` log + an in-process `FallbackGrantCounter`
The platform's observability primitive is `nestjs-pino` (`observability/logger.config.ts`) with
secret/PII redaction; there is no metrics-counter abstraction in `apps/api`. **Chosen:** on every
fallback *grant* of a `paid` resource, emit one `warn` structured log
`event: entitlement.fallback_grant` with `{ tenantId, courseId, accountId, accessRequirement }` (ids
only, no PII), and increment an injectable `FallbackGrantCounter` (a tiny `FallbackGrantSignalPort`).
**Alternative:** stand up an OTel metrics pipeline. **Why:** log-based alerting already satisfies
"alarmable" (FR-005); the counter port makes "exactly one signal per grant, no duplicates" assertable in
the contract test (SC-003) without a metrics backend. Deny refusals and provider-backed decisions emit no
such signal — the signal fires only when the fallback actually *grants* paid content.

### D7 — Content-access consults the same guard; tenant scope is explicit on every decision
**Chosen:** the new content-access consumer (course/lesson read gating) calls the same `EntitlementPort`
the guard backs, passing `(tenantId, accountId, courseId)` from the principal; the guard's course read is
tenant-scoped, so a `paid` course in another org resolves as "not this tenant's course" and is never
granted (FR-007, SC-004). **Alternative:** a separate content-side check. **Why:** FR-001 — exactly one
decision point; reusing it guarantees enrollment and content access can never disagree.

### D8 — No outbox event, no consent gate, no Redis
**Chosen:** a decision is a read, not a state change, so nothing is emitted to the outbox; the decision
captures no net-new PII, so no consent gate is added; correctness never depends on a cache, so no Redis.
**Why:** consistent with Art. VIII/XIV — emitting "a decision happened" with no subscriber, or caching a
correctness-critical answer, adds surface for no benefit.

## Open follow-ups (carried, not blocking)
- A per-tenant fallback-policy override (DB-backed) if an operator needs org-by-org control (D4).
- Surfacing the deny-mode 403 in a dedicated learner/checkout UI affordance once 029/030 own the screens
  (D5).
- Migrating the alarmable signal onto a real OTel metrics counter once a metrics pipeline exists, keeping
  the `FallbackGrantSignalPort` so call sites are unaffected (D6).
- Enriching `AccessRequirement` from 029's `BillingProduct` (e.g. auto-mark `paid` when a product is set)
  if product/marking drift becomes a concern (D3).
