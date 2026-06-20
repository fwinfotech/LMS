# Data Model: 020 — Subject-Data Erasure Engine

## New models (append-only ledger — PII-free)

### ErasureExecution
The append-only record that an erasure ran for a subject. One row per `(organizationId, requestId)`.

| field | type | notes |
|---|---|---|
| id | uuid PK | |
| organizationId | string | tenant scope (Article VII) |
| requestId | string | the 012 erasure-request id (idempotency key) |
| subjectKey | string | pseudonymous (`acct:<id>` / `guest:<id>`) — NOT a name/email |
| subjectType | enum ACCOUNT \| GUEST | |
| subjectAccountId | string? | FK-free ref; nulled-safe |
| subjectGuestId | string? | |
| reason | string? | free-text reason, no subject PII |
| status | enum EXECUTED \| PARTIAL \| NOOP | PARTIAL if any domain eraser failed |
| startedAt | DateTime | |
| completedAt | DateTime | |
| correlationId | string | Article XIII |
| createdAt | DateTime @default(now()) | |

Constraints: `@@unique([organizationId, requestId])` (idempotency); `@@index([organizationId, subjectKey])`.

### ErasureItem
Per-domain result of one execution. Counts + action only — **never content/PII**.

| field | type | notes |
|---|---|---|
| id | uuid PK | |
| executionId | uuid FK → ErasureExecution | |
| domain | enum ACCOUNT \| GUEST \| CHAT \| RECORDING \| FILE \| ATTENDANCE | |
| action | enum PSEUDONYMIZED \| TOMBSTONED \| DELETED \| NONE \| FAILED | |
| affectedCount | int | rows/objects affected |
| detail | string? | short, PII-free (e.g. error class on FAILED) |
| createdAt | DateTime @default(now()) | |

Constraint: `@@index([executionId])`.

## Append-only enforcement (`migrations-extra/append_only.sql`)
Add `no_update`/`no_delete` triggers on `erasure_execution` and `erasure_item` (mirrors
`audit_event`/`consent_record`). The test harness TRUNCATE bypasses them for resets.

## Reused existing columns (no change)
- `Account.erasedAt`, `Account.email`, `Account.displayName`, `Account.mfaSecretEnc` — pseudonymized/cleared.
- `GuestIdentity.erasedAt`, `GuestIdentity.displayName` — pseudonymized.
- `ChatMessage` tombstone fields — set by the existing moderation primitive.
- `ConsentRecord`, `AuditEvent` — **read-only here**; must survive erasure (append-only triggers already exist).
