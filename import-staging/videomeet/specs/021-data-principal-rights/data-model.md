# Phase 1 — Data Model: Data-Principal Rights-Request Portal (021)

All changes are **additive** to `packages/database/prisma/schema.prisma` (one versioned migration, `…_021_data_principal_rights`). **No existing model is altered** — the feature OWNS two new models and reuses the shipped Feature-020 `ErasureExecution` (referenced by id only, no back-relation). Conventions match the existing schema: uuid PK `@default(uuid())`, an `organizationId String` tenant column (Article VII), `createdAt`/`updatedAt`, `correlationId` (Article XIII), and snake_case `@@map` so the non-declarative DB triggers can bind by table name.

**Tenant scoping rule (Article VII):** both owned models carry `organizationId`. The controller path reads/writes only through the request-scoped `TenantPrismaService` (auto-filtered to the actor's org). The cross-org overdue sweeper is the ONE exception — it injects the raw global `PrismaClient` (so it sweeps every org) and stamps each audit event with the **row's own** `organizationId`, never a client-asserted one.

**PII-minimization rule (DPDP / Article XIII):** the request row holds **no raw PII** — only a pseudonymous `subjectKey` (`acct:<id>` | `guest:<id>`), an optional masked `subjectContactHint`, and a PII-free `reason`. This is what lets the request + ledger survive an ERASURE of their own subject (FR-010): erasing the subject's account leaves the pseudonymous reference intact as a compliance record.

**Append-only rule (Article XIV):** the transition ledger is UPDATE/DELETE-refused **at the DB level** via a trigger (`migrations-extra/append_only.sql`, reusing `audit_append_only()`). The request row is **intentionally mutable** (it carries the status lifecycle) and therefore has NO trigger.

---

## 1. Enums (additive)

```prisma
/// The four DPDP data-principal rights (s.12 access, s.12 correction/erasure, s.13
/// withdrawal). The requestType is fixed at intake and never changes.
enum RightsRequestType {
  ACCESS
  CORRECTION
  ERASURE
  WITHDRAWAL
}

/// The request lifecycle. RECEIVED (intake) → IDENTITY_VERIFIED (gate cleared) →
/// FULFILLED | REJECTED (terminal). "Overdue" is a FLAG (overdueFlaggedAt), NOT a
/// status — a past-due request stays RECEIVED/IDENTITY_VERIFIED.
enum RightsRequestStatus {
  RECEIVED
  IDENTITY_VERIFIED
  FULFILLED
  REJECTED
}
```

> `subjectType` (`'ACCOUNT' | 'GUEST'`) and `actorType` (`'ACCOUNT' | 'SYSTEM'`) are stored as plain `String` columns (validated in the DTO / service), not Prisma enums — matching the consent-record/erasure precedent for subject discriminators.

---

## 2. `DataPrincipalRightsRequest` — the mutable lifecycle row (FR-001…FR-005, FR-010; US1–US5)

```prisma
model DataPrincipalRightsRequest {
  id                         String              @id @default(uuid())
  organizationId             String              // tenant scope (Article VII)
  requestType                RightsRequestType
  status                     RightsRequestStatus @default(RECEIVED)
  subjectType                String              // 'ACCOUNT' | 'GUEST'
  subjectAccountId           String?             // set when subjectType=ACCOUNT
  subjectGuestId             String?             // set when subjectType=GUEST
  /// Pseudonymous subject key — 'acct:<id>' | 'guest:<id>'. NEVER a name/email. This is
  /// the only subject identifier the audit trail ever carries, and what survives an
  /// ERASURE of the subject (FR-010).
  subjectKey                 String
  subjectContactHint         String?             // PII-MINIMIZED (e.g. masked) — never a full email/phone
  reason                     String?             // free-text, PII-free
  identityVerifiedAt         DateTime?           // set on the RECEIVED → IDENTITY_VERIFIED flip
  identityVerificationMethod String?             // a PII-free method tag (e.g. 'MOCK_AUTO')
  /// SLA deadline = createdAt + RIGHTS_REQUEST_SLA_DAYS (server-authoritative; the client
  /// cannot set it — FR-002).
  dueAt                      DateTime
  /// Set EXACTLY ONCE by the overdue sweeper (the exactly-once primitive — FR-008).
  overdueFlaggedAt           DateTime?
  fulfilledAt                DateTime?
  rejectedAt                 DateTime?
  rejectionReason            String?             // PII-free (FR-007)
  /// The Feature-020 ErasureExecution id, set on an ERASURE fulfilment (FR-005). Null for
  /// ACCESS/CORRECTION/WITHDRAWAL (which are recorded fulfilments in this slice).
  erasureExecutionId         String?
  createdByAccountId         String              // the acting Admin
  correlationId              String              // Article XIII
  createdAt                  DateTime            @default(now())
  updatedAt                  DateTime            @updatedAt

  transitions DataPrincipalRightsTransition[]

  @@index([organizationId, status])
  @@index([organizationId, subjectKey])
  @@index([status, dueAt])                       // overdue sweeper claim key (FOR UPDATE SKIP LOCKED)
  @@index([organizationId, createdAt(sort: Desc)]) // org-scoped register view
  @@map("data_principal_rights_request")
}
```

- **Role:** the canonical record of one rights request and where it is in its lifecycle. Mutable by design.
- **Lifecycle (state machine, all flips GUARDED via `updateMany` with a status `where`):**
  - intake → `RECEIVED` (+ `dueAt` server-set, + an initial transition).
  - `verifyIdentity`: only a still-`RECEIVED` row flips to `IDENTITY_VERIFIED` (sets `identityVerifiedAt`, `identityVerificationMethod`). A re-verify of an already-verified row is an idempotent no-op (returns the current row).
  - `fulfil`: **default-denied unless `status === IDENTITY_VERIFIED`** (NO-FULFIL-BEFORE-VERIFY — else `409 RIGHTS_REQUEST_NOT_VERIFIED`, makes NO erasure call, writes NO FULFILLED transition). On the guarded flip → `FULFILLED` (sets `fulfilledAt`, `erasureExecutionId` for ERASURE). Re-fulfil of a `FULFILLED` row is an idempotent no-op.
  - `reject`: a `RECEIVED | IDENTITY_VERIFIED` row flips to `REJECTED` (sets `rejectedAt`, `rejectionReason`). A `FULFILLED` row cannot be rejected (`409`); a `REJECTED` row re-rejected is a no-op.
- **Overdue (FR-008):** `overdue` is a derived/flagged signal, not a status. A non-terminal (`RECEIVED | IDENTITY_VERIFIED`) row whose `dueAt <= now` is flagged by setting `overdueFlaggedAt` exactly once; `FULFILLED`/`REJECTED` rows are never flagged. The API surfaces `overdue: boolean` computed as `nonTerminal && dueAt <= now`.
- **Key invariant — survives its own ERASURE (FR-010):** because the row stores only `subjectKey`/`subjectContactHint`/`reason` (no raw PII), running the 020 erasure of the subject leaves this row and its ledger as a pseudonymous compliance record.

---

## 3. `DataPrincipalRightsTransition` — the append-only ledger (FR-006; SC-003; US6)

```prisma
model DataPrincipalRightsTransition {
  id             String               @id @default(uuid())
  organizationId String               // tenant scope (Article VII)
  requestId      String
  fromStatus     RightsRequestStatus? // null for the initial RECEIVED transition
  toStatus       RightsRequestStatus
  actorType      String               // 'ACCOUNT' | 'SYSTEM'
  actorAccountId String?              // the acting Admin (null for SYSTEM transitions)
  note           String?              // short, PII-free (e.g. 'verified (MOCK_AUTO)')
  correlationId  String
  createdAt      DateTime             @default(now())

  request DataPrincipalRightsRequest @relation(fields: [requestId], references: [id], onDelete: Restrict)

  @@unique([requestId, toStatus]) // idempotency — one transition per (request, target status)
  @@index([requestId])
  @@index([organizationId, createdAt])
  @@map("data_principal_rights_transition")
}
```

- **Role:** an immutable, ordered evidence trail. Replaying the ledger reconstructs the lifecycle walk (`[RECEIVED, IDENTITY_VERIFIED, FULFILLED]`, etc.) for compliance.
- **Append-only (DB trigger):** `BEFORE UPDATE` / `BEFORE DELETE` triggers (`data_principal_rights_transition_no_update` / `_no_delete`) call `audit_append_only()` and raise — a raw UPDATE/DELETE is refused by Postgres (proven in `rights-request-append-only.spec.ts`). The `onDelete: Restrict` on the relation additionally prevents an orphan-delete from removing ledger history.
- **Idempotency primitive (FR-006):** `@@unique([requestId, toStatus])` — every transition is keyed by its target status. A duplicate insert raises `P2002`, which the service swallows as a no-op, so a re-verify / re-fulfil / re-reject (and an overlapping sweeper tick) never writes a second transition.
- **Actor:** `ACCOUNT` for received/identity_verified/fulfilled/rejected (the acting Admin), `SYSTEM` for the server-authoritative overdue flag.

---

## 4. Reused (NOT owned) — Feature-020 `ErasureExecution`

An ERASURE fulfilment calls the `@Global` `ErasureOrchestratorService.execute(...)` **keyed by the rights-request id**, which upserts/returns an `ErasureExecution` unique on `(organizationId, requestId)`. The rights row stores the returned `executionId` in `erasureExecutionId`. There is **no schema change to 020** and no back-relation — the link is by id only. The unique `(organizationId, requestId)` key on the 020 side is what makes the ERASURE fulfilment idempotent (a re-fulfil returns the same execution; nothing runs twice — proven in `rights-erasure-fulfilment.spec.ts`).

---

## 5. Migration & constraints

- One additive migration `packages/database/prisma/migrations/…_021_data_principal_rights/migration.sql` (the two new tables + enums).
- Non-declarative trigger block (Prisma cannot express it declaratively, Article XVI) is pasted into the migration tail **and** appended to `prisma/migrations-extra/append_only.sql`: a `DO $$ … to_regclass('public.data_principal_rights_transition') …` guard that (re)creates `data_principal_rights_transition_no_update` and `_no_delete` triggers bound to the shared `audit_append_only()` function. The request table is deliberately given **no** trigger (it must stay mutable for the lifecycle).
- After the schema change: `pnpm --filter @repo/database migrate:dev -- --name 021_data_principal_rights`, regenerate the client (`postinstall`), then regenerate + commit the API contract (`pnpm --filter @repo/api-client generate`).
