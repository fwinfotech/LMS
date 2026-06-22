# Phase 1 — Data Model: Verified Party/Witness Identity (029)

This change is **additive** to `packages/database/prisma/schema.prisma`. **No existing model is rewritten.** The feature OWNS one model (`IdentityVerification`) and one enum (`IdentityVerificationStatus`), and adds back-relations only to `Organization` and `Meeting`. Conventions match the schema: uuid PK `@default(uuid())`, `organizationId String` tenant column + `Organization` relation (`onDelete: Cascade`), `createdAt`/`updatedAt`, a `correlationId` column (Article XIII), `@@map` to snake_case. The append-only/state-guard behavior is a non-declarative trigger in `prisma/migrations-extra/append_only.sql` (Prisma cannot express it).

**Tenant scoping rule (Article VII).** Every owned row carries `organizationId`. The model is read/written ONLY through the **raw global `PrismaClient`** (the `PRISMA` token), scoped by the org claim carried in the verified 002 session token — NEVER the request-scoped `TenantPrismaService` (the `@Public()` participant surface has no request actor; the 004/012/027/028 token-in-handler split). The admin evidence read is `@OrgScoped` + filters by the path `:orgId` the guard already proved the actor belongs to. One org never reads another's verifications (FR-006).

**PII-free rule (Article XIV / FR-005).** The model NEVER stores a document image/number or a name. Only the stable subject key (`'acct:<id>' | 'guest:<id>'`), a PII-free `method` label (e.g. `'MOCK_AUTO'`), and a PII-free `rejectedReason` label (e.g. `'MOCK_REJECT'`) are persisted. The audit events carry the same PII-free fields.

---

## 1. Enum (additive)

```prisma
/// IdentityVerification lifecycle (FR-002). PENDING (a proofing ceremony was started) →
/// VERIFIED (identity established; the ONLY status that unblocks admission) | REJECTED
/// (proofing failed; the subject stays blocked). Server-authoritative via the
/// IdentityProofingPort; once VERIFIED the row is append-only + DB-state-guarded (no revert).
enum IdentityVerificationStatus {
  PENDING
  VERIFIED
  REJECTED
}
```

`subjectType` reuses the existing **`AuditActorType`** enum (`ACCOUNT | GUEST`) — no new enum for the principal kind.

---

## 2. `IdentityVerification` — the append-only identity-proofing record (FR-001…FR-008; US1, US2, US3)

```prisma
model IdentityVerification {
  id             String @id @default(uuid())
  organizationId String // tenant boundary (Article VII)

  meetingId String // the meeting this identity verification is for (FR-001)

  /// The stable resolved subject key ('acct:<id>' | 'guest:<id>') — the party/witness.
  subjectKey       String
  subjectType      AuditActorType // ACCOUNT | GUEST (the data principal)
  subjectAccountId String?        // set when subjectType = ACCOUNT
  subjectGuestId   String?        // set when subjectType = GUEST

  status         IdentityVerificationStatus @default(PENDING) // PENDING | VERIFIED | REJECTED (FR-002)
  method         String?  // PII-free proofing method/step label (e.g. 'MOCK_AUTO') — NEVER document data
  verifiedAt     DateTime? // set on the PENDING → VERIFIED transition; never cleared (FR-002)
  rejectedReason String?  // PII-free rejection reason label (e.g. 'MOCK_REJECT') — NEVER document data

  correlationId String // Article XIII; flows from x-correlation-id

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  meeting      Meeting      @relation(fields: [meetingId], references: [id], onDelete: Cascade)

  @@unique([organizationId, meetingId, subjectKey])
  @@index([organizationId, meetingId, subjectKey, status])
  @@map("identity_verification")
}
```

**Role.** One row models the proofing state of ONE subject (party/witness) on ONE meeting. A standing `VERIFIED` row for `(org, meeting, subject)` is the **single thing** that unblocks the subject's media admission and lets the host satisfy the `IDENTITY_CHECK` required step. The two enforcement seams (the media NO-ADMIT gate and the host required-step verdict) both read this table through the same service predicates, so they always AGREE.

**Fields of note.**
- `subjectKey` — the convention `'acct:<id>'` (an account host) or `'guest:<id>'` (a guest party/witness); matches the media gate's `resolvedIdentityKey`.
- `subjectType` / `subjectAccountId` / `subjectGuestId` — denormalized principal facts; exactly one of the id columns is set per `subjectType`.
- `method` — set on the transition out of `PENDING` from the proofing result (`'MOCK_AUTO'` on verify, `'MOCK_REJECT'` on reject). PII-free.
- `verifiedAt` — set on `PENDING → VERIFIED`; the DB guard refuses ever clearing it.
- `rejectedReason` — set on `PENDING → REJECTED`. PII-free label only.

**Constraints / indexes.**
- `@@unique([organizationId, meetingId, subjectKey])` — one verification per subject per meeting per org. This is the **idempotency anchor (FR-006)**: a duplicate verify finds the existing row (or catches `P2002` on a concurrent create) and returns it, with no second `started` event.
- `@@index([organizationId, meetingId, subjectKey, status])` — the gate hot path: `hasVerified(org, meeting, subject)` is a covered `status = 'VERIFIED'` lookup.
- `@@map("identity_verification")` — the physical table name the trigger and the immutability spec reference.

**Append-only / state-guard (DB trigger — FR-002).** See [§4](#4-append-only--state-guard-trigger-fr-002). The row is the **only-forward identity ledger**: a `VERIFIED` row can never revert, `verifiedAt` can never be cleared, and no row can be `DELETE`d. A `PENDING` row may still legitimately advance to `VERIFIED` or `REJECTED` (the ceremony completes).

---

## 3. Back-relations (additive only)

```prisma
model Organization {
  // … existing fields/relations unchanged …
  identityVerifications IdentityVerification[]
}

model Meeting {
  // … existing fields/relations unchanged …
  identityVerifications IdentityVerification[] // feature 029 — per-meeting identity-verification records (additive)
}
```

No other existing model is touched. The feature READS (never writes) `Meeting` (for `organizationId`, `hostAccountId`) and `MeetingRequiredStep` (to test whether the meeting carries an `IDENTITY_CHECK` step), and `GuestIdentity` / `MeetingOccurrence` while resolving a session token to a subject principal.

---

## 4. Append-only / state-guard trigger (FR-002)

In `packages/database/prisma/migrations-extra/append_only.sql` (also pasted into the migration's tail — the `guardian_verification_immutable` precedent). A `BEFORE UPDATE OR DELETE` trigger on `identity_verification` that `RAISE`s:

```sql
CREATE OR REPLACE FUNCTION identity_verification_immutable() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'IdentityVerification is append-only (feature 029): DELETE refused';
  END IF;
  IF OLD."status" = 'VERIFIED' AND NEW."status" <> 'VERIFIED' THEN
    RAISE EXCEPTION 'IdentityVerification cannot revert from VERIFIED (feature 029): UPDATE refused';
  END IF;
  IF OLD."verifiedAt" IS NOT NULL AND NEW."verifiedAt" IS NULL THEN
    RAISE EXCEPTION 'IdentityVerification verifiedAt cannot be cleared (feature 029): UPDATE refused';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
-- trigger identity_verification_no_revert created via a to_regclass guard (no-op until the table exists)
```

- **Three refusals:** a `DELETE` of any row; a status change moving away from `VERIFIED`; a clearing of `verifiedAt` on a row that had it. Each leaves the row unchanged.
- **Still allowed:** `PENDING → VERIFIED` and `PENDING → REJECTED` (the legitimate proofing completion) and setting `verifiedAt` on the verify transition.
- The trigger binds via `to_regclass('public.identity_verification') IS NOT NULL`, so it is a no-op until 029 creates the table and self-installs thereafter.

Proven by `apps/api/test/identity-verification-immutability.spec.ts` (the four refusal cases + the legitimate `PENDING → VERIFIED` advance).

---

## 5. Migration & constraints

- One additive migration `029_identity_verification` (`prisma migrate dev --create-only --name 029_identity_verification`), with the `identity_verification_immutable()` block appended to BOTH `migrations-extra/append_only.sql` and the migration's `migration.sql` tail (the `guardian_verification_immutable` precedent), then `prisma migrate dev`.
- No secret columns exist on this model (PII-free, label-only), so no pino redaction path is added for it.
- After the schema change: regenerate the client (`postinstall`), then regenerate + commit the API contract (`pnpm --filter @repo/api-client generate`).
