# Quickstart: Subject-Data Erasure Engine (020)

How to exercise feature 020 locally. This feature is the **executor** behind the `RETENTION_ERASURE_PORT`
seam — it ships **no controller of its own**. It is driven through the existing intake surfaces:
feature 012's `POST /orgs/{orgId}/consent-erasure-requests`, feature 001's self-service
`POST /me/erasure`, and (later) feature 021's rights portal — all of which route to the same orchestrator.
References [data-model.md](./data-model.md), [research.md](./research.md), and
[contracts/](./contracts/); does not duplicate field lists.

## Prerequisites

- Postgres dev cluster up on `localhost:5434` (DB `videomeet`). See the repo memory note `local-db-setup`.
- From repo root: `pnpm install` (regenerates the Prisma client via `postinstall`).
- Set the DB URL for DB-hitting commands:
  `export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"`.

## 1. Apply the additive migration + the append-only triggers

```bash
pnpm --filter @repo/database migrate:dev -- --name 020_subject_data_erasure
```
Adds the `ErasureExecution` + `ErasureItem` models, the `ErasureStatus` / `ErasureDomain` /
`ErasureItemAction` enums, the `@@unique([organizationId, requestId])` idempotency key, and the
`@@index([organizationId, subjectKey])` / `@@index([executionId])` indexes
([schema.prisma](../../packages/database/prisma/schema.prisma)). Then apply the append-only triggers
(`erasure_execution_no_update/no_delete`, `erasure_item_no_update/no_delete`) from
[`migrations-extra/append_only.sql`](../../packages/database/prisma/migrations-extra/append_only.sql)
to the dev + test DBs. Confirm the change is additive (no other feature's table is touched):
```bash
pnpm --filter @repo/database exec prisma migrate status
```

## 2. No new env, no new contract surface

This feature adds no env keys and no endpoints, so there is nothing to regenerate in
`@repo/api-client`. The orchestrator runs in-process; no live external call exists. The clock is injected
(`new Date()` at the orchestrator boundary) so the integration tests are deterministic.

## 3. Org-mediated erasure via the 012 intake (the primary path) — happy path

Auth: an **Owner/Admin** with the `consent:manage` permission (MFA-gated). An Auditor (read-only) is
denied.

1. `POST /orgs/{orgId}/consent-erasure-requests` with
   `{ subjectType: "ACCOUNT", subjectAccountId: "<id>", reason?: "<PII-free reason>" }`
   (or `{ subjectType: "GUEST", subjectGuestId: "<id>" }`). Response **202 Accepted** with
   `{ requestId, subjectKey, routedTo: "retention_erasure_seam", recordedAt }`. The `requestId` is the
   orchestrator's idempotency key.
2. Under the hood, `ConsentAdminService.recordErasureRequest` calls
   `RETENTION_ERASURE_PORT.routeErasure(...)` → `OrchestratingErasureAdapter` →
   `ErasureOrchestratorService.execute(...)`, which fans out across the registered erasers.
3. For an ACCOUNT subject, the account is pseudonymized in place (the **same** path as `/me/erasure`):
   `email → erased+<accountId>@erased.invalid`, `displayName → "Erased user"`, `mfaSecretEnc → null`,
   `erasedAt → now()`, sessions + recovery codes revoked. For a GUEST subject, `displayName → "Erased
   guest"`, `erasedAt → now()`.
4. An `ErasureExecution` row (`status: EXECUTED`) is written with one `ErasureItem` per domain
   (`domain`, `action: PSEUDONYMIZED`, `affectedCount: 1`) — **counts + action only, never the PII**.
5. The audit trail records the erasure as the union of `consent.erasure_requested` (the caller) +
   `account.erased` / `account.membership_left` (account eraser) or `guest.erased` (guest eraser) — all
   hash-chained and PII-free. The subject's prior `consent_record` rows are **untouched** (append-only;
   retained as pseudonymous refs).

## 4. Self-service erasure via the 001 path (same executor core)

Auth: the **subject themselves** (a `@SelfService()` route — the actor's own session).

1. `POST /me/erasure` with `{ password: "<current password>" }`. Response **202 Accepted**
   `{ erased: true }`.
2. This calls `AccountsService.erase → anonymizeAccount(...)` — the exact same anonymization core the
   ACCOUNT eraser reuses, so a self-service and an org-mediated erasure produce identical results.
3. **Guard:** a wrong password → **401 INVALID_CREDENTIALS** (re-authentication required before erasure).

## 5. Key guard / negative cases

- **Idempotent replay.** Re-submitting an erasure for the same `(organizationId, requestId)` re-runs
  nothing: the orchestrator returns the prior execution (`idempotentReplay: true`), and exactly **one**
  `ErasureExecution` row exists. (Driven directly in the engine test; surfaced via 021's re-fulfil which
  returns the same `erasureExecutionId`.)
- **Tenant isolation.** An org attempting to erase an account that is **not its member** → the account
  eraser reports `action: NONE`, `detail: "not-in-org"`; the execution `status` is `NOOP`; the outsider
  account is **untouched** (`erasedAt` still null, `displayName` unchanged).
- **Sole-owner refusal (PARTIAL, fail-isolated).** Erasing the **only active OWNER** of an org throws
  `LAST_OWNER` (HTTP 409 on the self-service path; caught by the orchestrator on the fan-out path). The
  orchestrator records the ACCOUNT item as `action: FAILED` (detail = the error **class name** only),
  the execution `status` becomes `PARTIAL`, the owner is **not** erased, and other domains still erase —
  never silent. Resolution: transfer ownership first.
- **Auditor denied.** `POST /orgs/{orgId}/consent-erasure-requests` as an **Auditor** → **403
  PERMISSION_DENIED** (`consent:manage` is mutating; Auditor is read-only).
- **Cross-org request id.** A foreign `:orgId` on the consent route → **404 NOT_FOUND** (indistinguishable
  from nonexistent — tenant isolation; enforced by the 012 controller's `@OrgScoped` guard chain).
- **Append-only ledger.** An attempt to UPDATE or DELETE an `erasure_execution` / `erasure_item` row is
  refused at the DB level by the `audit_append_only()` triggers.

## 6. Verify the executor actually ran

```bash
export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"
pnpm --filter @repo/api test -- subject-erasure-engine
```
This proves the four engine invariants: `ERASURE-COMPLETE`, `APPEND-ONLY-SURVIVES`, `IDEMPOTENT`,
`TENANT-ISOLATED`, plus `PARTIAL (fail-isolated)`. Companion suites:
`us4-consent-erasure-request.spec.ts` (the 012 intake now reaches the real executor),
`audit-attribution-erasure.spec.ts` (the erased actor's audit survives + the chain still verifies), and
`rights-erasure-fulfilment.spec.ts` (021 fulfilment runs this orchestrator, idempotent).

## 7. Run the gates (all green before report)

```bash
export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"
pnpm gate    # typecheck && lint && test && build && gate:security
```
