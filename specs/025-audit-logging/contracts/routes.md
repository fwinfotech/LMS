# Contracts: Audit Logging REST routes

**Feature ID:** `025-audit-logging` · OpenAPI 3.1 (tag `audit`) · all under `/v1`

> Read-only surface. Recording is internal-only via the 001 `AuditRecordPort` — there are NO write
> endpoints. All routes require an authenticated reviewer (JWT) AND the member-management capability
> (org-admin); otherwise 403.

## `GET /v1/audit`
List the organization's audit trail, time-ordered (most recent first), with the detail payload omitted.

- **Auth:** JWT required; caller must hold the member-management capability (8 `PolicyService`).
- **Query params:**
  - `action` (string, optional) — exact-match the action descriptor.
  - `resource` (string, optional) — exact-match the affected record kind.
- **Scope:** filtered to the caller's `tenantId`; capped at the most recent 200 entries.
- **Response 200:** array of
  `{ id, action, actorId, resource, resourceId, createdAt (ISO 8601) }`.
  The `payload` (detail metadata) is deliberately excluded (FR-008/015 — no personal data).
- **Errors:**
  - `403` — caller is not an authorized reviewer (`Audit review requires an administrator`).

> Inferred follow-ups (not shipped): actor and date-range filters, cursor pagination, and a single-entry
> `GET /v1/audit/{id}` route.

## `GET /v1/audit/verify`
Re-derive the caller's per-tenant hash chain and report tamper-evidence status.

- **Auth:** JWT required; member-management capability required.
- **Scope:** the caller's `tenantId` chain.
- **Response 200:** `{ valid: boolean, count: number }` — `valid: false` indicates the chain failed to
  re-derive (an entry was altered, removed, or reordered).
- **Errors:**
  - `403` — caller is not an authorized reviewer.

> Inferred follow-up (not shipped): a `POST /v1/audit/verify` over an explicit range returning the first
> divergence point, and `POST/GET /v1/audit/exports` for an asynchronous machine-readable export job.

## Typed error reference
| Status | Code / condition | When |
|---|---|---|
| 403 | unauthorized read (`ForbiddenError`) | caller lacks the member-management capability |

(No 409/422 paths: there are no transitions or mutating filters in this read-only slice.)
