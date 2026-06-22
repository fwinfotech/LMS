# Quickstart: Data-Principal Rights-Request Portal (021)

How to exercise feature 021 locally against its REAL endpoints. Identity verification is **mock/no-live** (`MockIdentityVerificationAdapter` auto-verifies as `MOCK_AUTO` — no external IDV call). An ERASURE fulfilment drives the shipped Feature-020 erasure engine. References [data-model.md](./data-model.md), [contracts/](./contracts/), and the [plan](./plan.md); does not duplicate field lists or implementation bodies.

All admin routes live under `/orgs/{orgId}/…` and reuse the **012 consent permissions** (no new permission):

- reads (`GET`) require `consent:read` — Owner / Admin / **Auditor**.
- writes (`POST` lifecycle actions) require `consent:manage` — Owner / Admin (MFA-gated).

## Prerequisites

- Postgres dev cluster up on `localhost:5434` (see `memory/local-db-setup.md`).
- `pnpm install` (regenerates the Prisma client).
- `export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"` for DB-hitting commands.

## 1. Apply the additive migration

```bash
pnpm --filter @repo/database migrate:dev -- --name 021_data_principal_rights
```
Adds `RightsRequestType` + `RightsRequestStatus` enums, the `data_principal_rights_request` (mutable) and `data_principal_rights_transition` (append-only) tables, and — pasted into the migration tail + `migrations-extra/append_only.sql` — the UPDATE/DELETE-refusing triggers on the transition table (reusing `audit_append_only()`). The request table is intentionally left mutable.

## 2. Configure env (safe defaults)

```
RIGHTS_REQUEST_SLA_DAYS=30                  # dueAt = createdAt + N days (server-authoritative)
RIGHTS_REQUEST_OVERDUE_SWEEP_ENABLED=false # tests/dev invoke the sweeper directly (Article X)
```
The AppModule disables ALL crons under `NODE_ENV=test` regardless.

## 3. Receive a rights request (US1 — `consent:manage`)

`POST /orgs/{orgId}/rights-requests` (201) — `CreateRightsRequestDto`:

```jsonc
{
  "requestType": "ERASURE",              // ACCESS | CORRECTION | ERASURE | WITHDRAWAL
  "subjectType": "ACCOUNT",              // ACCOUNT | GUEST
  "subjectAccountId": "<uuid>",          // required when subjectType=ACCOUNT
  // "subjectGuestId": "<uuid>",         // required when subjectType=GUEST instead
  "subjectContactHint": "r***@members.test", // optional, PII-MINIMIZED (≤120 chars)
  "reason": "data principal requested erasure"  // optional, PII-free (≤500 chars)
}
```
The response (`RightsRequestDetailDto`) shows `status: "RECEIVED"`, a server-set `dueAt` 30 days out, a derived `subjectKey: "acct:<id>"`, and a one-entry `transitions` ledger (`fromStatus: null → toStatus: "RECEIVED"`). An audit `rights_request.received` is written (PII-free — no name/email).

> Guard: omitting `subjectAccountId` when `subjectType=ACCOUNT` (or `subjectGuestId` for GUEST) → **422 VALIDATION_FAILED**.

## 4. Verify identity (US2 — `consent:manage`)

`POST /orgs/{orgId}/rights-requests/{id}/verify-identity` (200, **empty body**). Routes through `IdentityVerificationPort`; the mock auto-verifies. The row flips `RECEIVED → IDENTITY_VERIFIED`, sets `identityVerificationMethod: "MOCK_AUTO"`, appends an `IDENTITY_VERIFIED` transition, and audits `rights_request.identity_verified`.

## 5. Fulfil (US3 — `consent:manage`)

`POST /orgs/{orgId}/rights-requests/{id}/fulfil` (200, **empty body**).

- **ERASURE:** drives `ErasureOrchestratorService.execute(...)` keyed by the request id → one `ErasureExecution` (status `EXECUTED`); the returned `executionId` is stored in `erasureExecutionId`. The subject account is actually pseudonymized (`erasedAt` set, `displayName: "Erased user"`, email rotated).
- **ACCESS / CORRECTION / WITHDRAWAL:** a recorded fulfilment in this slice — `erasureExecutionId` stays `null`.

The row flips `IDENTITY_VERIFIED → FULFILLED`, appends a `FULFILLED` transition, audits `rights_request.fulfilled`. The `transitions` ledger now reads `[RECEIVED, IDENTITY_VERIFIED, FULFILLED]`.

> **Key guard — NO-FULFIL-BEFORE-VERIFY:** calling `fulfil` while the request is still `RECEIVED` → **409 RIGHTS_REQUEST_NOT_VERIFIED**, with NO erasure call, NO `ErasureExecution`, NO FULFILLED transition, and NO `rights_request.fulfilled` audit event. (`no-fulfil-before-verify.spec.ts`.)
> **Idempotency:** re-`fulfil` of a FULFILLED ERASURE request returns the SAME `erasureExecutionId` and runs nothing twice (one execution, one FULFILLED transition).

## 6. Reject (US4 — `consent:manage`)

`POST /orgs/{orgId}/rights-requests/{id}/reject` (200) — `RejectRightsRequestDto`:

```jsonc
{ "reason": "duplicate of an earlier request" }   // required, 1–500 chars, PII-free
```
A non-terminal (`RECEIVED | IDENTITY_VERIFIED`) row flips to `REJECTED` (sets `rejectedAt`, `rejectionReason`) and audits `rights_request.rejected`. A `FULFILLED` request cannot be rejected → **409**.

## 7. Track SLA / overdue (US5)

The overdue signal is server-driven. In tests/dev, drive the sweeper directly (no `@Cron` wait):

```ts
const sweeper = app.get(RightsRequestOverdueSweeper);
await sweeper.markOverdueDue();   // returns the count flagged
```
A past-due, non-terminal request gets `overdueFlaggedAt` set **exactly once** + one `rights_request.overdue` SYSTEM audit event. A re-run is a no-op. A `FULFILLED`/`REJECTED` request is NEVER flagged. `overdue` is a FLAG, not a status — the row's `status` is unchanged. (`rights-request-overdue-sweeper.spec.ts`.)

## 8. Read the register + evidence (US6 — `consent:read`)

- `GET /orgs/{orgId}/rights-requests?status=&requestType=&subjectKey=` (200) → `RightsRequestListDto { items: RightsRequestSummaryDto[] }` (each summary carries the derived `overdue` boolean), newest first.
- `GET /orgs/{orgId}/rights-requests/{id}` (200) → the full `RightsRequestDetailDto` incl. the ordered append-only `transitions` ledger.
- An **Auditor** can run both reads but CANNOT verify/fulfil/reject (`consent:manage` required) → **403 PERMISSION_DENIED**.

## 9. Key negative cases

| Attempt | Result |
| --- | --- |
| Fulfil before verify | **409 RIGHTS_REQUEST_NOT_VERIFIED** (nothing erased) |
| Another org's `:id` (read or act) | **404 RIGHTS_REQUEST_NOT_FOUND** (indistinguishable from nonexistent) |
| Auditor verify/fulfil/reject | **403 PERMISSION_DENIED** |
| Reject a FULFILLED request | **409 RIGHTS_REQUEST_NOT_VERIFIED** (invalid transition) |
| Raw UPDATE/DELETE on a transition row | DB trigger refuses (append-only) |

## 10. Run the targeted suites

```bash
export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"
pnpm --filter @repo/api test -- \
  us1-rights-request-lifecycle no-fulfil-before-verify rights-erasure-fulfilment \
  rights-request-append-only rights-request-tenant-isolation rights-request-overdue-sweeper
```
Or the full gate from the repo root: `pnpm gate`.
