# Contracts — Billing & Subscriptions (015)

**OpenAPI-first** (Article XI). Every endpoint below is implemented in NestJS with
`class-validator` DTOs + `@nestjs/swagger` decorators; the OpenAPI 3.1 document is
emitted to `apps/api/openapi.json` and the typed client regenerated into
`packages/api-client` (`pnpm --filter @repo/api-client generate`). `apps/admin` and
`apps/web` consume **`@repo/api-client` only** (Article XIX) and mock HTTP from the
contract via MSW (Article XX), **including webhook-driven state** for tests.

## Conventions

- **Base path**: owner/finance/auditor routes are **org-scoped** under
  `/orgs/:orgId/billing/...` and carry `@OrgScoped()` + `@RequirePermission(...)`. The
  `PermissionsGuard` binds `:orgId` to the actor's ACTIVE membership; a foreign org id
  surfaces as **404 NOT_FOUND** (indistinguishable from nonexistent — tenant isolation,
  Article VII). Tenant-owned reads/writes go through `TenantPrismaService`.
- **Plan catalog** (`GET /billing/plans`) is platform-level reference (read-only,
  authenticated) — not org-scoped data, but the response is the same for every org.
- **Webhook** (`POST /billing/webhooks/:processor`) is **public** (no session — the
  processor calls it); it is authenticated by a **signature check** + **Zod payload
  validation** before any billing logic runs (Article XVII). It is mapped to its org via
  the stored `processorSubscriptionRef`, never a client-supplied org id.
- **Auth**: Bearer access token (feature 001) for all org-scoped routes. Missing/invalid
  → **401**. The webhook route is exempt (signature-authenticated).
- **Validation**: global `ValidationPipe` (whitelist + forbidNonWhitelisted). A bad
  body/param → **400 VALIDATION_FAILED** (or a specific code in [errors.md](./errors.md)).
- **Idempotency**: write routes that change commercial state accept an optional
  `Idempotency-Key` header; the webhook is exactly-once via the unique `(processor,
  eventId)` ledger row (Article XII).
- **Audit**: every commercial **write** + every applied webhook + every server-driven
  transition emits through the 009 `AuditRecorder` **in the same transaction** (no
  unaudited path, FR-027); a write whose audit fails rolls back.
- **Redaction**: financial/PII fields (card token, full PAN) are never stored
  (tokens/references only) and are redacted in operational logs (Articles XIII/XVIII).
- **Money**: amounts are integer **minor units (paise)** in `*Minor` fields; currency
  is `INR`. The SPA formats with `Intl.NumberFormat('en-IN', { style: 'currency',
  currency: 'INR' })`.

## Permissions used / added

| Permission | Holders | Kind | Used by |
|---|---|---|---|
| **`billing:read`** *(new, read)* | Owner, Admin, Auditor | read | subscription GET, seats GET, add-ons GET, invoices GET, entitlements GET, plans GET |
| `billing:manage` *(existing; mutating + privileged + MFA-gated)* | Owner | write | subscription PUT (plan change), seats PUT/POST/DELETE, add-ons PUT, payment-method attach |

`billing:manage` is **already present** in `packages/shared/src/rbac.ts` (Owner-only;
in `MUTATING_PERMISSIONS` and `PRIVILEGED_PERMISSIONS`). `billing:read` is **added**
(Owner/Admin/Auditor) and is **never** in `MUTATING_PERMISSIONS`, so the
Auditor-read-only matrix test automatically covers it (Article VI, SC-011). The Auditor
holds `billing:read` only — never `billing:manage`. Host/Assistant/Participant hold
neither → denied + recorded (default-deny).

> **Finance-capable role note**: per spec C5 + research A5, commercial writes are gated
> to the **Owner** (the §3 billing authority) via `billing:manage`. The six-role model
> (001) is fixed; granting `billing:manage` to Admin (the "finance admin") is an
> access-policy choice that needs no new role or interface change.

## Error codes (this feature)

See [errors.md](./errors.md). Summary: `400 VALIDATION_FAILED`,
`400 WEBHOOK_VALIDATION_FAILED` (malformed/untrusted payload), `403 PERMISSION_DENIED`,
`403 MFA_ENROLLMENT_REQUIRED` (privileged writes), `404 NOT_FOUND` (foreign/unknown
org / plan / add-on / invoice / grant), `409 INVALID_SUBSCRIPTION_STATE`,
`409 SEAT_FLOOR_BREACH`, `409 PLAN_NOT_SELECTABLE`, `409 WEBHOOK_STALE_EVENT`,
`409 ADDON_STATE_CONFLICT`, `409 SEAT_GRANT_STATE_CONFLICT`.

## Endpoint index

| Contract | Routes |
|---|---|
| [plans.md](./plans.md) | `GET /billing/plans` |
| [subscription.md](./subscription.md) | `GET /orgs/:orgId/billing/subscription`, `PUT /orgs/:orgId/billing/subscription/plan` |
| [seats.md](./seats.md) | `GET /orgs/:orgId/billing/seats`, `PUT /orgs/:orgId/billing/seats`, `POST /orgs/:orgId/billing/seats/grants`, `DELETE /orgs/:orgId/billing/seats/grants/:grantId` |
| [add-ons.md](./add-ons.md) | `GET /orgs/:orgId/billing/add-ons`, `PUT /orgs/:orgId/billing/add-ons/:addOnKey` |
| [invoices.md](./invoices.md) | `GET /orgs/:orgId/billing/invoices`, `GET /orgs/:orgId/billing/invoices/:invoiceId` |
| [entitlements.md](./entitlements.md) | `GET /orgs/:orgId/billing/entitlements` |
| [webhooks.md](./webhooks.md) | `POST /billing/webhooks/:processor` |

## Deliberately absent

- No cross-tenant / platform-operator billing routes (org-scoped only, spec C5/C7).
- No `POST/PUT/DELETE` an Auditor could call (the Auditor holds `billing:read` only;
  writes require `billing:manage`, which it lacks).
- No invoice mutation/delete route (invoices are immutable, FR-023 — append-only trigger).
- No raw-card-data field anywhere (tokens/references only, FR-018).
- No usage-metering / overage / reseller routes (V2, spec C3).
- No notification-delivery route (016 owns delivery; this feature fires triggers/events).
