# Contracts: Entitlement Guard — internal ports, config & signals

**Feature ID:** `035-entitlement-guard`

This slice adds **no new HTTP routes** — it is an internal guard consulted in-process by enrollment (015)
and course-content access, behind the existing 008 `EntitlementPort`. The contracts below are the
internal port/config/signal surfaces, plus the **one re-coded error** on an existing route.

## No new HTTP routes

The single entitlement decision point is consumed in-process, not exposed as an endpoint (FR-001). No
`GET /v1/...entitlement...` route is added; a public "check entitlement" endpoint would duplicate the
in-process decision with no consumer and risk drift. The only externally visible change is the **error
code** on the existing enroll route (below).

## Re-coded error on an existing route (015)

```
POST /v1/courses/{courseId}/enrollments      (existing — owned by 015)
```

- **Auth:** authenticated learner/admin (unchanged, `JwtAuthGuard`).
- **Change:** when the course is `paid`, no real entitlement provider is registered, and the fallback
  policy is `deny`, the enroll attempt is refused with:
  - `403 Forbidden`, body code **`ENTITLEMENT_UNAVAILABLE`** (was the generic
    `EntitlementDeniedError`/`FORBIDDEN`), with a localized message
    (e.g. *"This course isn't available to purchase yet."*) and the request correlation id.
- **Distinct from:**
  - `404 Not Found` (`CourseNotEnrollableError`) — course missing/unpublished/not in this tenant.
  - `403 Forbidden` `FORBIDDEN` (`EnrollForbiddenError`) — actor may not manage this enrollment (not
    authorized).
- A `free` course, or any course while a real provider is present or the policy is `allow`, enrolls
  exactly as today (`201`/`200`). `@repo/api-client` is regenerated so the new error code is in the typed
  union for this route; no route shape changes.

Error → status mapping (via the existing `domain-error.mapper`, Art. X):

| Domain error | kind | HTTP | code |
|---|---|---|---|
| `EntitlementUnavailableError` | `forbidden` | 403 | `ENTITLEMENT_UNAVAILABLE` |
| `EnrollForbiddenError` | `forbidden` | 403 | `FORBIDDEN` |
| `CourseNotEnrollableError` | `not_found` | 404 | `NOT_FOUND` |

## Internal decision point (port)

The reusable decision point both surfaces consult. `EntitlementGuard` implements the existing 008
`EntitlementPort` and is bound to the `ENTITLEMENT` token (rebound from `DefaultEntitlementAdapter`), so
`EnrollmentsService` and the content-access consumer call it unchanged:

```ts
// 008 port (unchanged signature) — apps/api/src/modules/auth/domain/ports.ts
interface EntitlementPort {
  isAllowed(tenantId: string, accountId: string, resource: string): Promise<boolean>;
}

// 035 — apps/api/src/modules/entitlement
class EntitlementGuard implements EntitlementPort {
  // free course           -> true
  // provider registered   -> defer entirely to the 008 EntitlementRegistry resolver
  // no provider + 'allow'  -> emit one entitlement.fallback_grant signal, then true
  // no provider + 'deny'   -> throw EntitlementUnavailableError (paid resource, no provider)
  isAllowed(tenantId: string, accountId: string, resource: string): Promise<boolean>;
}
```

> Note: `isAllowed` returning `false` is reserved for the rare boolean-style caller; the deny path throws
> `EntitlementUnavailableError` so 015's existing `if (!allowed) throw EntitlementDenied` boundary and the
> distinct-code requirement both hold. The richer `EntitlementDecision` (`{ allowed, source, reason }`) is
> the guard's internal return used to drive the signal; the port surface stays boolean for compatibility.

## Internal supporting ports

```ts
// Tenant-scoped read of the 011 course marking (035 -> 011).
interface CourseAccessRequirementPort {
  // 'free' | 'paid'; defaults to 'free'; a course not visible in this tenant resolves as not-granted.
  accessRequirement(tenantId: string, courseId: string): Promise<'free' | 'paid'>;
}

// Whether a real entitlement resolver has been registered (029 fills it). Additive to 008's registry.
interface ProviderProbe {
  hasProvider(): boolean;
  isAllowed(tenantId: string, accountId: string, resource: string): Promise<boolean>; // delegates
}

// The alarmable observability signal (no PII).
interface FallbackGrantSignalPort {
  emitGrant(input: {
    tenantId: string; accountId: string; courseId: string; accessRequirement: 'paid';
  }): void;
}
```

## Configuration contract

| Env var | Type | Default | Meaning |
|---|---|---|---|
| `ENTITLEMENT_FALLBACK_POLICY` | `allow` \| `deny` (optional) | unset | Operator override. When unset, the policy is environment-driven: `deny` in `production`, `allow` otherwise. Validated in `envSchema`; read via `AppConfigService`. |

Resolution rule (pure, unit-tested): `override ?? (nodeEnv === 'production' ? 'deny' : 'allow')`.

## Observability signal contract (alarmable)

- **Signal:** Pino `warn` structured log, stable field `event: "entitlement.fallback_grant"`.
- **Payload (no PII):** `{ tenantId, courseId, accountId, accessRequirement: "paid", correlationId }`.
- **Counter:** `FallbackGrantCounter` increments by exactly one per emitted signal (powers SC-003 in the
  contract test).
- **When:** emitted **only** when the fallback (no provider) *grants* a `paid` resource (allow mode).
  Never on deny refusals, never on provider-backed decisions, never on `free` resources.
- **Alarm/SLO:** any non-zero `entitlement.fallback_grant` rate in production = paid content granted for
  free (mis-wired or not-yet-wired 029) → page the operator.

## Deferred (not in this release)

- A per-tenant fallback-policy override (DB-backed) — only the env-level override ships now.
- A public "preview entitlement" HTTP route for the checkout UI — composed later from the in-process guard
  by 029/030.
- Migrating the alarmable signal onto an OTel metrics counter (the `FallbackGrantSignalPort` stays stable
  so call sites are unaffected).
