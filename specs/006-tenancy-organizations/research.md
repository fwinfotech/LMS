# Research: Tenancy & Organizations

**Feature ID:** `006-tenancy-organizations`

Key decisions resolving the source-prompt `[NEEDS CLARIFICATION]` markers and shaping the build.

## D1 — Organization resolution mechanism (FR-008)
- **Decision:** Resolve the acting organization explicitly from an `X-Org-Id` request header, stashed on
  the per-request context by `tenantContextMiddleware` and read via `@CurrentTenantId()`. Never inferred
  from a stored DB row alone (Art. IV).
- **Alternatives rejected:** per-org subdomain/hostname routing (operational overhead, TLS/DNS per org,
  premature at this scale); post-sign-in org selector only (doesn't cover service-to-service / API
  callers). The header primitive is reusable by every later feature and added < 5ms.

## D2 — Department depth (FR-005)
- **Decision:** Nested hierarchy with a single optional `parentId` per department (self-relation
  `DepartmentTree`). Flat per-tenant queries + a child-count check cover the tree without recursive SQL.
- **Alternatives rejected:** flat list (can't mirror real org structure); materialized-path / closure
  table (premature for ~50 departments per org).

## D3 — Policy catalog (FR-007)
- **Decision:** A small platform-defined catalog (`selfSignupAllowed`, `defaultMemberRole`,
  `brandingOverrideAllowed`) with allowed values + defaults; `validatePolicy` rejects out-of-range
  values (422) and retains the prior value; reads merge stored values over catalog defaults.
- **Alternatives rejected:** free-form key/value (no bounds → unsafe); a separate policy schema service
  (over-engineered for a bounded set).

## D4 — Branding storage
- **Decision:** Inline branding columns on `Tenant` (logoUrl, primary, accent) with a partial-merge
  update — branding is a small fixed bundle with no independent lifecycle.
- **Alternatives rejected:** a separate `Branding` table/aggregate (extra join on the hottest read path).

## D5 — Handle uniqueness coordination (FR-004)
- **Decision:** Application-level pre-check (`findByHandle`) backed by a globally-unique DB constraint
  (`slug @unique`) as the source of truth; `HandleTakenError` (409). Redis was considered for
  cross-instance claim coordination but the unique constraint is authoritative; Redis remains available
  for fair-use but is never the source of truth.
- **Alternatives rejected:** Redis-only claim (not durable / not authoritative).

## D6 — OrganizationMembership ownership
- **Decision:** Defer the actor↔org capacity model to the authorization feature (008); this slice
  defines the organization, its structure, and isolation, assuming the platform can identify the actor.
- **Alternatives rejected:** modeling membership/roles here (would pre-empt and likely diverge from 008's
  RBAC design).

## D7 — Event emission scope
- **Decision:** Emit `OrganizationCreated` / `OrganizationStatusChanged` via the outbox (drained in the
  write transaction); capture department/profile/policy/branding changes through the `@Audit(...)`
  administrative trail rather than domain events.
- **Alternatives rejected:** emitting a domain event for every mutation (no current subscribers; the
  audit trail already satisfies FR-009's reviewable, attributable record).

## D8 — Per-tenant fair-use (FR-011)
- **Decision:** Reuse the shared rate-limit primitive from feature 001; a dedicated per-tenant token
  bucket is a documented follow-up to be added when measured contention justifies it.
