# Contracts: Data Lifecycle & Retention — REST routes

**Feature ID:** `026-data-lifecycle-retention`
**Base:** `/v1` · **Tag:** `retention` · **Auth:** `JwtAuthGuard` on all routes (`@CurrentUser()`
principal carries `accountId`, `tenantId`, `role`).

> Typed errors use the feature-001 machine-readable envelope with a correlation ID. Routes here are
> low-volume administrative control actions.

## GET /v1/retention/policy
Returns the active retention policy for the admin compliance view.

- **Authz:** administrator (`PolicyService.canManageMembers`) — else **403** `forbidden`.
- **200 →** `{ purgeable: { table, dataClass, windowDays }[], neverPurged: string[] }`
  - `purgeable` = `PURGEABLE_TABLES`; `neverPurged` = `APPEND_ONLY_TABLES`.
- **Errors:** `403` (not an administrator), `401` (unauthenticated).

## POST /v1/retention/purge
Hard-deletes every soft-deleted row past its class retention window, batched and lock-skipping.

- **Authz:** platform administrator (`role === 'super_admin'`) — else **403** `forbidden`
  (`"Retention purge is a platform-administrator action"`).
- **Body:** none.
- **200 →** `{ results: { table, dataClass, purged }[], total: number }`.
- **Side effects:** removes eligible rows in batches of 500 via `FOR UPDATE SKIP LOCKED`
  (dispose-at-most-once); writes audit `retention.purged`. Append-only stores never touched.
- **Errors:** `403` (not a platform administrator), `401`.
- *(inferred)* Idempotent in effect (re-running purges only newly-eligible rows); no `Idempotency-Key`
  required today.

## POST /v1/retention/offboard/{tenantId}
Offboards an organization: produces a per-table count manifest, then soft-deletes the org root so its
data enters the retention window. Append-only audit/consent rows are deliberately retained.

- **Path:** `tenantId` — the organization to offboard.
- **Authz:** platform administrator (`role === 'super_admin'`) — else **403** `forbidden`
  (`"Tenant offboarding is a platform-administrator action"`).
- **Body:** none.
- **200 →** `{ tenantId: string, manifest: Record<table, count> }` — counts across all owned tables
  (purgeable + append-only), keyed by `tenant_id` (org root by `id`).
- **Side effects:** soft-deletes the `tenants` root where `deleted_at IS NULL` (idempotent — a
  re-offboard no-ops the already-deleted root); writes audit `tenant.offboarded` with the manifest.
- **Errors:** `403` (not a platform administrator), `401`.
- *(inferred)* No `409` is currently emitted for an already-offboarded tenant; the soft-delete is a
  conditional no-op. A `409`/`Idempotency-Key` for repeat offboarding is a documented refinement.

---

## Status code summary
| Code | When |
|---|---|
| 200 | Successful policy view / purge / offboarding |
| 401 | Missing or invalid access token |
| 403 | Caller lacks the required role (administrator for policy; super_admin for purge/offboarding) |

> 409 (invalid transition, e.g. dispose-before-export-confirmed) and 422 (validation) were specified in
> the plan for a fuller offboarding state machine; the shipped slice realizes a single-step manifest +
> soft-delete, so those codes are not currently emitted — noted as a follow-up if the
> requested→exported→confirmed→disposed lifecycle is expanded.
