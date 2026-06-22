# Requirements Checklist: Subject-Data Erasure Engine (020)

**Purpose**: Map each functional requirement (FR) and success criterion (SC) in [spec.md](../spec.md) to
its shipped status + the safety-invariant test(s) that prove it. All requirements are **DONE / shipped**
(account + guest erasers; chat/recording/file/attendance erasers are tracked follow-ups — the registry is
open). Verified against the merged code, not aspiration.

**Feature**: [spec.md](../spec.md) · **Plan**: [plan.md](../plan.md) · **Data model**:
[data-model.md](../data-model.md) · **Contracts**: [contracts/README.md](../contracts/README.md)

## Functional requirements

- [x] **FR-001** — `RETENTION_ERASURE_PORT` bound to an orchestrator that runs registered erasers
  (replacing `RecordOnlyErasureAdapter`) via `useExisting`; interface frozen.
  → [`erasure.module.ts:25`](../../../apps/api/src/erasure/erasure.module.ts)
  (`{ provide: RETENTION_ERASURE_PORT, useExisting: OrchestratingErasureAdapter }`),
  [`orchestrating-erasure.adapter.ts`](../../../apps/api/src/erasure/orchestrating-erasure.adapter.ts).
  **Proof:** `us4-consent-erasure-request.spec.ts` — "the request now reaches the REAL executor: the
  guest identity's PII is pseudonymized".

- [x] **FR-002** — Idempotent per `(organizationId, requestId)`: a unique constraint + P2002 catch makes
  a retry a successful no-op.
  → `@@unique([organizationId, requestId])` ([schema.prisma](../../../packages/database/prisma/schema.prisma)),
  read-first + P2002 guard ([`erasure-orchestrator.service.ts:47,133`](../../../apps/api/src/erasure/erasure-orchestrator.service.ts)).
  **Proof:** `IDEMPOTENT` invariant in
  [`subject-erasure-engine.spec.ts`](../../../apps/api/test/subject-erasure-engine.spec.ts) (re-run →
  `idempotentReplay: true`, one execution row); `IDEMPOTENT-REPLAY` in
  [`rights-erasure-fulfilment.spec.ts`](../../../apps/api/test/rights-erasure-fulfilment.spec.ts).

- [x] **FR-003** — Account erasure pseudonymizes `email` + `displayName`, nulls `mfaSecretEnc`, sets
  `erasedAt`; row retained as a pseudonymous reference.
  → reuses [`AccountsService.anonymizeAccount`](../../../apps/api/src/accounts/accounts.service.ts) (the
  shared self-service/orchestrator core), [`account-eraser.ts`](../../../apps/api/src/accounts/account-eraser.ts).
  **Proof:** `ERASURE-COMPLETE` in `subject-erasure-engine.spec.ts` (`email ===
  erased+<id>@erased.invalid`, `displayName === "Erased user"`, `erasedAt` not null, `mfaSecretEnc`
  null).

- [x] **FR-004** — Guest erasure pseudonymizes `displayName` and sets `erasedAt`.
  → [`guest-eraser.ts:51`](../../../apps/api/src/guests/guest-eraser.ts) (`displayName → "Erased guest"`,
  `erasedAt → now()`).
  **Proof:** `us4-consent-erasure-request.spec.ts` (`erasedGuest.displayName === "Erased guest"`,
  `erasedAt` not null).

- [~] **FR-005** — Chat erasure tombstones the subject's messages via the existing moderation primitive.
  → **Deferred to follow-up F-A** ([tasks.md](../tasks.md) T013/F-A). The `CHAT` domain exists in the
  `ErasureDomain` enum + `SubjectEraser` type; no chat eraser is registered yet. Honestly flagged in
  `tasks.md`, not silently dropped — the registry is open, so it is one additive `register(this)`.
  **No regression:** the engine is proven with account+guest; adding chat needs no engine change.

- [x] **FR-006** — Every execution writes an append-only `ErasureExecution` + per-domain `ErasureItem`
  (counts + action only, never PII); the ledger tables are DB-enforced append-only.
  → models in [schema.prisma](../../../packages/database/prisma/schema.prisma); triggers in
  [`append_only.sql:263-286`](../../../packages/database/prisma/migrations-extra/append_only.sql).
  **Proof:** `ERASURE-COMPLETE` asserts the serialized execution contains neither the original email nor
  the displayName; `APPEND-ONLY-SURVIVES` asserts UPDATE and DELETE on `erasure_execution` both reject.
  **Note (vs. spec):** the spec/plan named a hash-chained `data_rights.erasure_executed` audit event;
  the shipped code instead emits the existing domain events (`account.erased` / `account.membership_left`
  / `guest.erased`) + the caller's `consent.erasure_requested`. The append-only ledger requirement is met
  in full; see [research.md](../research.md) R8 for the audit-event decision.

- [x] **FR-007** — All work tenant-scoped by `organizationId` (Article VII) + carries the request's
  `correlationId` (Article XIII).
  → account eraser requires `Membership(accountId, organizationId)`
  ([`account-eraser.ts:45`](../../../apps/api/src/accounts/account-eraser.ts)); guest eraser filters
  `{ id, organizationId }`; `correlationId` stamped on the `ErasureExecution` row.
  **Proof:** `TENANT-ISOLATED` in `subject-erasure-engine.spec.ts` (org A erasing org B's member →
  `NOOP`, item `NONE`/`not-in-org`, outsider untouched).

- [x] **FR-008** — A domain eraser failure does not abort the others; the execution records `PARTIAL` and
  the failure is audited (never silently dropped).
  → fail-isolated `try/catch` per eraser
  ([`erasure-orchestrator.service.ts:83`](../../../apps/api/src/erasure/erasure-orchestrator.service.ts);
  `FAILED` item stores the error class name only, `anyFailed → PARTIAL`).
  **Proof:** `PARTIAL (fail-isolated)` in `subject-erasure-engine.spec.ts` (sole-owner erasure throws
  `LAST_OWNER` → ACCOUNT item `FAILED`, execution `PARTIAL`, owner NOT erased).

## Success criteria

- [x] **SC-001** — The `RetentionErasurePort` default changes from "executes nothing" to "executes and
  ledgers"; post-erasure account PII is unrecoverable.
  **Proof:** `ERASURE-COMPLETE` (`subject-erasure-engine.spec.ts`) + `us4-consent-erasure-request.spec.ts`
  (the 012 request now erases the guest).

- [x] **SC-002** — Safety invariants green: `ERASURE-COMPLETE`, `APPEND-ONLY-SURVIVES`,
  `TENANT-ISOLATED`, `IDEMPOTENT` (+ `PARTIAL (fail-isolated)`).
  **Proof:** all five `it(...)` invariants in
  [`subject-erasure-engine.spec.ts`](../../../apps/api/test/subject-erasure-engine.spec.ts).

- [x] **SC-003** — The existing 012 erasure-request flow now reaches a real executor with no interface
  change; its tests stay green + a new test proves it now erases.
  **Proof:** [`us4-consent-erasure-request.spec.ts`](../../../apps/api/test/us4-consent-erasure-request.spec.ts)
  (202 + `routedTo: retention_erasure_seam`, prior consent records untouched, the guest now erased; an
  Auditor is denied with `PERMISSION_DENIED`).

## Acceptance scenarios (US1)

- [x] **AS1** — account `email`/`displayName` pseudonymous, `mfaSecretEnc` null, `erasedAt` set →
  `ERASURE-COMPLETE`.
- [x] **AS2** — the subject's `consent_record` + `audit_event` rows still exist (append-only preserved) →
  `us4-consent-erasure-request.spec.ts` (consent count unchanged, the accept record still present) +
  [`audit-attribution-erasure.spec.ts`](../../../apps/api/test/audit-attribution-erasure.spec.ts) (audit
  events persist, render as "Erased user", chain still verifies).
- [x] **AS3** — an `ErasureExecution` (status `EXECUTED`) + one `ErasureItem` per domain written →
  `ERASURE-COMPLETE`. (The audit event is the domain `*.erased` event, not a `data_rights.*` event — see
  FR-006 note.)
- [x] **AS4** — a second erasure for the same `(organizationId, requestId)` mutates nothing, one ledger
  row → `IDEMPOTENT`.
- [x] **AS5** — erasing org A's subject leaves an identically-keyed subject in org B untouched →
  `TENANT-ISOLATED`.

## Edge cases

- [x] Subject with no data in a domain → that eraser reports `affectedCount: 0`, action `NONE` (account
  `not-found` / guest `not-in-org`); execution still resolves (`NOOP` when no domain had effect).
  → `TENANT-ISOLATED` exercises the `NONE`/`not-in-org` branch.
- [x] An eraser throws → its item is `FAILED` (PII-free, error class only), execution `PARTIAL`, other
  domains still erase. → `PARTIAL (fail-isolated)`.

## Notes

- **Shipped scope (this branch):** engine + ledger + idempotency + append-only triggers + port rebind +
  **ACCOUNT & GUEST** erasers, with `ERASURE-COMPLETE` / `APPEND-ONLY-SURVIVES` / `TENANT-ISOLATED` /
  `IDEMPOTENT` / `PARTIAL` invariants green.
- **Follow-ups (registry open, tracked in [tasks.md](../tasks.md)):** F-A chat eraser (FR-005), F-B
  recording/file blob erasers, F-C attendance eraser, F-D surface partial-failure retry + an optional
  cross-domain `data_rights.*` execution-level audit event to the 021 rights portal.
- **Discrepancy logged:** the planned `data_rights.erasure_executed` / `DataRightsEvents` shared-kernel
  additions were not built; the existing per-domain audit events + the append-only ledger cover the
  Article XIV obligation. See [research.md](../research.md) R8.
