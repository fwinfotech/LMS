# Feature Specification: Subject-Data Erasure Engine (DPDP s.12 executor)

**Feature Branch**: `020-subject-data-erasure`
**Source**: [GAP-ANALYSIS.md](../../GAP-ANALYSIS.md) §2 (P0 #2) — "On-demand data-principal erasure has no
executor; the seam routes 012→014→010 and dead-ends."

## Overview

Feature 012 lets an org record a data-principal **erasure request** and routes it to the
`RetentionErasurePort` — whose only binding today is `RecordOnlyErasureAdapter`, which logs and
**executes nothing**. This feature supplies the missing **executor**: a server-authoritative orchestrator
that fans an erasure request out across every personal-data domain, **pseudonymizes/deletes** the
subject's PII, and writes an append-only **erasure ledger** + hash-chained audit — while the
tamper-evident audit and append-only consent records for that subject **survive** (DPDP keeps the lawful
record of the erasure itself).

This is the executor only; the self-service rights *portal* (access/correction/withdrawal lifecycle,
identity verification, SLA timers) is feature 021, which calls this engine.

### Scope
- A `SubjectErasureRegistry` that personal-data modules register an **eraser** into at startup (the
  established port/registry pattern; no new dependency edges into the owning modules).
- An `ErasureOrchestrator` bound to `RETENTION_ERASURE_PORT` (replacing the no-op) that runs every
  registered eraser for `(organizationId, subjectKey)`, idempotently, recording an append-only
  `ErasureExecution` + per-domain `ErasureItem` rows and `data_rights.*` audit events.
- Domain erasers for **accounts** (pseudonymize email/displayName, clear MFA secret, set `erasedAt`),
  **guests** (pseudonymize `displayName`, set `erasedAt`), and **chat** (tombstone the subject's
  messages via the existing moderation primitive).

### Out of Scope
- **Rights-request lifecycle & identity verification** — feature 021. This engine executes a request;
  it does not own intake, verification, SLA, or status surfacing.
- **Object-store blob deletion for recordings/files & attendance pseudonymization** — registered as
  follow-up erasers (the registry is open); listed in `tasks.md` as P1 within this domain. The engine
  ships with accounts/guests/chat erasers wired and proven.
- **Scheduled retention deletion** (time-window sweeps) — owned by 008/010/006/013/014; unchanged. This
  is the *out-of-band, per-subject* "delete THIS subject now" path.

## User Scenarios & Testing *(mandatory)*

### User Story 1 — An org executes a data-principal's erasure request (Priority: P1)
An Owner/Admin (or feature 021 on the principal's behalf) submits an erasure request for an account
subject. The engine pseudonymizes the account's PII, tombstones their chat, records a ledger row with
per-domain counts, and emits `data_rights.erasure_executed`. Re-submitting the same request is a no-op.

**Acceptance**
- AS1: After execution, the subject's `Account.email`/`displayName` are pseudonymous, `mfaSecretEnc` is
  null, `erasedAt` is set; no original PII is recoverable through any read path.
- AS2: The subject's `consent_record` and `audit_event` rows **still exist** (append-only preserved) —
  the lawful record of consent and of the erasure survives.
- AS3: An `ErasureExecution` row (status `EXECUTED`) with one `ErasureItem` per domain (action +
  affectedCount) is written; a `data_rights.erasure_executed` audit event is hash-chained.
- AS4 (idempotent): a second erasure for the same `(organizationId, requestId)` performs no further
  mutation and records no second execution (one ledger row).
- AS5 (tenant-isolated): erasing org A's subject leaves an identically-keyed subject in org B untouched.

### Edge cases
- Subject with no data in a domain → that eraser reports `affectedCount: 0`, action `NONE`; execution
  status is still `EXECUTED`.
- An eraser throws → its item records `status: FAILED` with no PII; the execution is `PARTIAL` and the
  failure is audited; other domains still erase (fail-isolated, never silent — surfaced for retry by 021).

## Requirements *(mandatory)*

- **FR-001** The system MUST bind `RETENTION_ERASURE_PORT` to an orchestrator that executes registered
  erasers (replacing `RecordOnlyErasureAdapter`), via `useExisting` (interface frozen; Article XI/XIX).
- **FR-002** Erasure MUST be idempotent per `(organizationId, requestId)` — a unique constraint + P2002
  catch makes a retry a successful no-op (Article XII).
- **FR-003** Account erasure MUST pseudonymize `email` and `displayName`, null `mfaSecretEnc`, and set
  `erasedAt`; the row is retained as a pseudonymous reference (FR-042 of 001; append-only FKs survive).
- **FR-004** Guest erasure MUST pseudonymize `displayName` and set `erasedAt`.
- **FR-005** Chat erasure MUST tombstone the subject's messages through the existing moderation
  tombstone (content removed, row + audit survive).
- **FR-006** Every execution MUST write an append-only `ErasureExecution` + per-domain `ErasureItem`
  (counts + action only — **never PII**) and emit a hash-chained `data_rights.erasure_executed` audit
  event (Article XIV). The ledger tables MUST be DB-enforced append-only (no UPDATE/DELETE).
- **FR-007** All work MUST be tenant-scoped by `organizationId` (Article VII) and carry the request's
  correlation id (Article XIII).
- **FR-008** A domain eraser failure MUST NOT abort the others; the execution records `PARTIAL` and the
  failure is audited (never silently dropped).

## Success Criteria *(mandatory)*
- **SC-001** The `RetentionErasurePort` default behavior changes from "executes nothing" to "executes and
  ledgers" — proven by an integration test that the post-erasure account PII is unrecoverable.
- **SC-002** Safety invariants green: `ERASURE-COMPLETE`, `APPEND-ONLY-SURVIVES`, `TENANT-ISOLATED`,
  `IDEMPOTENT`.
- **SC-003** The existing 012 erasure-request flow (consent-admin) now reaches a real executor with **no
  interface change** — its existing tests stay green; a new test proves the request now erases.
