# Contracts — Subject-Data Erasure Engine (020)

**This feature ships NO controller, route, or DTO of its own.** It is the **executor** bound behind the
existing `RETENTION_ERASURE_PORT` seam. Its "contract" is therefore (a) the **internal port** it
implements, plus (b) the **existing HTTP intake surfaces** that route to it. The machine-readable HTTP
contract is the emitted [`apps/api/openapi.json`](../../../apps/api/openapi.json) /
[`packages/api-client/src/schema.ts`](../../../packages/api-client/src/schema.ts); this README is the
human-readable per-feature excerpt of *how the executor is reached and what it does*.

## A. The internal port this feature binds (the real seam)

`RetentionErasurePort` — frozen interface in
[`apps/api/src/consent/retention-erasure.port.ts`](../../../apps/api/src/consent/retention-erasure.port.ts).
Feature 020 repoints its DI binding from the no-op `RecordOnlyErasureAdapter` to
`OrchestratingErasureAdapter` via `useExisting` (interface unchanged — Article XI/XIX).

```ts
routeErasure(input: ErasureRouteInput): Promise<void>
```

`ErasureRouteInput` (all caller-supplied, PII-free except the resolved subject ids):

| field | type | notes |
| --- | --- | --- |
| `organizationId` | string | tenant scope (Article VII) |
| `requestId` | string | the 012 erasure-request id — the orchestrator's idempotency key (Article XII) |
| `subjectKey` | string | pseudonymous roster key: `acct:<id>` \| `guest:<id>` |
| `subjectType` | `'ACCOUNT' \| 'GUEST'` | |
| `subjectAccountId` | string \| null | set when `subjectType === ACCOUNT` |
| `subjectGuestId` | string \| null | set when `subjectType === GUEST` |
| `actorAccountId` | string | the org actor that requested the erasure (audit attribution) |
| `reason` | string \| null | PII-free reason |
| `correlationId` | string | Article XIII |

The orchestrator's own result type (returned to in-process callers like 021, **not** over HTTP):

`ErasureExecuteResult` = `{ executionId: string; status: 'EXECUTED' | 'PARTIAL' | 'NOOP'; idempotentReplay: boolean }`.

## B. HTTP surfaces that route to this executor (owned by other features)

| Route | Owner | Auth | What it does here |
| --- | --- | --- | --- |
| `POST /orgs/{orgId}/consent-erasure-requests` | 012 (consent-admin) | `@OrgScoped` + `@RequirePermission('consent:manage')` (Owner/Admin, MFA) | mints a `requestId`, calls `routeErasure` → this executor, emits `consent.erasure_requested`; returns **202** `{ requestId, subjectKey, routedTo, recordedAt }` |
| `POST /me/erasure` | 001 (accounts) | `@SelfService()` (the subject's own session) | re-auth by password, then `AccountsService.anonymizeAccount` — the **same core** the ACCOUNT eraser reuses; returns **202** `{ erased: true }` |
| `POST /orgs/{orgId}/rights-requests/{id}/fulfil` | 021 (rights portal) | `@OrgScoped` + rights permission | on an `IDENTITY_VERIFIED` ERASURE request, calls the orchestrator keyed by the rights-request id; stores + returns `erasureExecutionId` |

### `POST /orgs/{orgId}/consent-erasure-requests` — request DTO

`ConsentErasureRequestDto`
([`consent/dto/consent-withdrawal.dto.ts`](../../../apps/api/src/consent/dto/consent-withdrawal.dto.ts)):

| field | type | required | constraint |
| --- | --- | --- | --- |
| `subjectType` | `'ACCOUNT' \| 'GUEST'` | yes | `@IsIn(['ACCOUNT','GUEST'])` |
| `subjectAccountId` | string (uuid) | when ACCOUNT | `@IsUUID`, optional |
| `subjectGuestId` | string (uuid) | when GUEST | `@IsUUID`, optional |
| `reason` | string | no | `@MaxLength(500)`, PII-free |
| `correlationId` | string | no | `@MaxLength(200)` |

Response `ErasureRequestResultDto`: `{ requestId: uuid, subjectKey: string, routedTo: 'retention_erasure_seam', recordedAt: date-time }` — HTTP **202 Accepted**.

### `POST /me/erasure` — request DTO

`ErasureRequestDto` (accounts) — `{ password: string }` (current password, for re-auth). Response
`{ erased: true }` — HTTP **202 Accepted**.

## C. The executor's behavior (the contract callers rely on)

Given a routed request, `ErasureOrchestratorService.execute`:

1. **Idempotency check** on `(organizationId, requestId)` — a prior execution short-circuits and re-runs
   nothing (`idempotentReplay: true`).
2. **Fan-out** across `SubjectErasureRegistry.list()` — each `SubjectEraser.erase(subject)` runs
   **fail-isolated** (a throw → that domain's item is `FAILED` with the error **class name** only; other
   domains continue).
3. **Persist** one append-only `ErasureExecution` + one `ErasureItem` per domain (`domain`, `action`,
   `affectedCount`, PII-free `detail`).
4. **Status:** `PARTIAL` (any eraser threw) → else `EXECUTED` (any effect) → else `NOOP`.

### `EraseResult` per domain (`SubjectEraser.erase`)

| field | type | notes |
| --- | --- | --- |
| `action` | `'PSEUDONYMIZED' \| 'TOMBSTONED' \| 'DELETED' \| 'NONE'` | (`FAILED` is added by the orchestrator on throw) |
| `affectedCount` | number | rows/objects affected |
| `detail` | string? | short, PII-free (e.g. `already-erased`, `not-in-org`, `not-found`) |

### Shipped erasers

| domain | action(s) | what it mutates / guard |
| --- | --- | --- |
| `ACCOUNT` ([account-eraser.ts](../../../apps/api/src/accounts/account-eraser.ts)) | `PSEUDONYMIZED` / `NONE` | reuses `anonymizeAccount`; requires membership in the org (else `NONE`/`not-in-org`); already-erased → `affectedCount: 0`/`already-erased`; sole-owner → throws `LAST_OWNER` → `FAILED` |
| `GUEST` ([guest-eraser.ts](../../../apps/api/src/guests/guest-eraser.ts)) | `PSEUDONYMIZED` / `NONE` | `displayName → "Erased guest"`, `erasedAt → now()`, emits `guest.erased`; org-scoped (else `NONE`/`not-in-org`) |
| `CHAT` / `RECORDING` / `FILE` / `ATTENDANCE` | — | enum + interface exist; **no registered eraser yet** (follow-ups F-A…F-C — the registry is open) |

## D. Audit events emitted on this path (Article XIV, PII-free, hash-chained)

There is **no** `data_rights.*` orchestrator-level event in the shipped code (the plan proposed one; it
was not built — see [research.md](./research.md) R8). The audit trail is the union of the existing
domain events:

| action | emitted by | target |
| --- | --- | --- |
| `consent.erasure_requested` | 012 caller ([consent-events.ts](../../../apps/api/src/audit/consent-events.ts)) | `ConsentRecord` (the `requestId`) |
| `account.erased` | account eraser → `anonymizeAccount` ([accounts.service.ts](../../../apps/api/src/accounts/accounts.service.ts)) | `Account` |
| `account.membership_left` | `anonymizeAccount` (when it revokes the membership) | `Membership` |
| `guest.erased` | guest eraser ([identity-access-events.ts](../../../apps/api/src/audit/identity-access-events.ts)) | `GuestIdentity` |

## E. Error / outcome codes on the intake routes

| Code / outcome | HTTP | Meaning |
| --- | --- | --- |
| `PERMISSION_DENIED` | 403 | Auditor (or any non-`consent:manage` actor) tried the org erasure request |
| `NOT_FOUND` | 404 | Foreign `:orgId` (tenant isolation, indistinguishable from nonexistent) |
| `VALIDATION_FAILED` | 400 | Bad body/param (global `ValidationPipe`, whitelist + forbidNonWhitelisted) |
| `INVALID_CREDENTIALS` | 401 | Wrong password on `POST /me/erasure` |
| `LAST_OWNER` | 409 | Sole active OWNER erasure refused (transfer ownership first) — surfaces as a `PARTIAL` `FAILED` item on the fan-out path |
| `NOOP` (execution status) | 202 | Cross-tenant / no-data subject — nothing erased, no PII leak |

## Conventions

- **Tenant scoping** (Article VII): every eraser filters by `organizationId` at the data layer; a
  cross-org subject is a `NONE`/`NOOP`, never a leak or a 500.
- **Idempotency** (Article XII): `@@unique([organizationId, requestId])` + a P2002 catch = exactly-once.
- **Audit** (Article XIV): every mutation emits a PII-free, hash-chained event in the same transaction as
  the change; the subject's `audit_event` + `consent_record` rows are retained as pseudonymous refs and
  the chain still verifies.
- **Redaction** (Article XIII): the ledger stores counts + action + an error **class name** only — never
  the email, displayName, or an error message.
