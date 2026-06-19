# Quickstart: Entitlement Guard (Fail-Closed for Paid Content)

**Feature ID:** `035-entitlement-guard`

Demonstrates the slice end-to-end: mark a course `paid`, prove deny-mode refuses enroll **and** content
access with the distinct code, prove allow-mode grants and fires exactly one alarmable signal, prove a
registered provider makes the guard defer with zero fallback grants, and prove cross-tenant isolation.

## Prerequisites
- A running `apps/api` against local Postgres (see the run-full-stack-locally memory), with the
  `course.access_requirement` migration applied (`pnpm --filter @repo/database migrate`).
- A published course (011/012) and an enrolled-capable learner (008/015).
- Know the config knob: `ENTITLEMENT_FALLBACK_POLICY` (`allow` | `deny`). Unset ⇒ `deny` in production,
  `allow` otherwise.

## Run the tests for this slice
```bash
# from the repo root
pnpm --filter @repo/api test -- entitlement
# or run the whole gate
pnpm gate
```
The integration suite (`apps/api/src/modules/entitlement/entitlement.integration.test.ts`) and the
invariant suite (`entitlement.invariant.test.ts`) run against `TEST_DATABASE_URL` and are skipped when no
test DB is configured. The pure `resolveFallback` truth-table test runs with no DB.

## Demo A — deny mode (production-like): paid content fails closed
Set `NODE_ENV=production` (or `ENTITLEMENT_FALLBACK_POLICY=deny`) and ensure **no** provider is
registered (i.e. the billing module is not wired / no resolver).

1. Mark a course `paid` (011 owns the marking):
   ```
   the course's access_requirement = 'paid'
   ```
2. Enroll the learner in the paid course → refused with the distinct code:
   ```
   POST /v1/courses/{paidCourseId}/enrollments
   → 403 { "error": { "code": "ENTITLEMENT_UNAVAILABLE", "message": "This course isn't available to purchase yet.", "correlationId": "..." } }
   ```
3. Open the paid course's content → same single decision point refuses it identically (`403`,
   `ENTITLEMENT_UNAVAILABLE`).
4. A `free` course is untouched — enroll and content access both succeed:
   ```
   POST /v1/courses/{freeCourseId}/enrollments → 201/200
   ```

## Demo B — allow mode: grant + exactly one alarmable signal
Set `ENTITLEMENT_FALLBACK_POLICY=allow` (or run non-production with no override), still **no** provider.

1. Enroll in the paid course → succeeds (today's behavior):
   ```
   POST /v1/courses/{paidCourseId}/enrollments → 201/200
   ```
2. Observe exactly one alarmable signal in the logs (no PII):
   ```
   WARN event=entitlement.fallback_grant tenantId=... courseId=... accountId=... accessRequirement=paid
   ```
   The `FallbackGrantCounter` incremented by exactly one (asserted in the contract test). Re-running the
   enroll path emits one signal per *grant* attempt, never zero on a grant and never a duplicate for a
   single decision (SC-003). A `free` course produces **no** signal.

## Demo C — real provider present: the guard defers, zero fallback grants
Register a real resolver exactly as billing (029) does:
```ts
// as in BillingModule.onModuleInit
entitlementRegistry.register((tenantId, accountId, resource) =>
  billingEntitlement.isEntitled(tenantId, accountId, resource));
```
1. Enroll in the paid course → the answer now comes from the provider (e.g. denied unless the learner has
   a paid invoice/subscription for it).
2. **Zero** `entitlement.fallback_grant` signals are emitted regardless of the answer — the fallback
   branch never runs while a provider is present (SC-002). No call site in 015 or content access changed
   to make this happen (FR-006).

## Negative / isolation paths
- **Cross-tenant:** an org-A principal attempting a `paid` course that belongs to org B → never granted;
  the tenant-scoped course read resolves it as not this tenant's course (fail-closed), 0 cross-org grants
  across the suite (SC-004).
- **Unknown marking:** a course whose `access_requirement` is an unexpected value is treated as `paid`
  (fail-closed), never silently allowed in deny mode.
- **Distinctness:** the deny refusal code `ENTITLEMENT_UNAVAILABLE` is never confused with
  `NOT_FOUND` (not enrolled / missing course) or `FORBIDDEN` (not authorized) (SC-005).

## Cross-module check
With the billing module wired (029), Demos A/B no longer reach the fallback at all — the registry now has
a resolver, so the guard defers and the interim guard is effectively superseded with no code change at the
enrollment or content-access call sites (the exact handoff FR-006 promises).
