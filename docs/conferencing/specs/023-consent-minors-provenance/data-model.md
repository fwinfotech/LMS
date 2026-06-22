# Phase 1 — Data Model: Verifiable Parental Consent + Age-Gating (023)

All changes are **additive** to `packages/database/prisma/schema.prisma` and EXTEND feature 012's consent corpus — **no existing model is structurally altered** except `ConsentRecord` (three additive nullable provenance columns) and `Organization` (additive back-relations). Two new owned models (`SubjectAgeProfile`, `GuardianConsentVerification`), two new enums (`ConsentAgeBand`, `GuardianVerificationStatus`). One additive migration (`023_consent_minors_provenance`). Conventions match the existing schema: uuid PK `@default(uuid())`, `organizationId String` tenant column + `Organization` relation (`onDelete: Cascade` for org-owned records), `@@unique`/`@@index`, `@@map` to snake_case table names, `createdAt`/`updatedAt`, `correlationId` per row (Article XIII).

**Tenant scoping rule (Article VII):** every owned model carries `organizationId`. The admin ceremony plane (`ConsentMinorService`) reads/writes through the request-scoped `TenantPrismaService` (so a foreign org/id is `NOT_FOUND` by construction); the singleton gate (`MinorConsentGate`) reads via the raw global `PrismaClient` with an EXPLICIT `organizationId` filter on every query (the `ConsentEvaluator`/`ConsentRequirementResolver` precedent — a request-scoped client would poison the singleton evaluator that injects it).

**Append-only rule (Article VIII):**
- `GuardianConsentVerification` is **APPEND-ONLY + STATE-GUARDED** — once `VERIFIED` it can never revert to `PENDING`/`REJECTED`, `verifiedAt` can never be cleared, and the row can never be `DELETE`d. Enforced by the `guardian_verification_immutable()` `BEFORE UPDATE OR DELETE` trigger in `prisma/migrations-extra/append_only.sql` (the `recording_immutable_integrity` / `certificate_immutable_issuance` precedent). A `PENDING` row may still legitimately advance to `VERIFIED`/`REJECTED`.
- `SubjectAgeProfile` is **INTENTIONALLY MUTABLE** — re-declaration is an idempotent upsert, so it gets **NO trigger**.
- `ConsentRecord` remains append-only (the 009 `consent_record` trigger) — the three new provenance columns are covered automatically (no trigger change).

**Data-minimization rule (Article IV / DPDP s.9):** the enforcement input is the declared `ageBand` (and the derived `isMinor` flag). The optional `dateOfBirth` is minimized evidence — **never** the enforcement input and **never** written to an audit payload. The raw `acknowledgmentText` is retained on the immutable record for evidence but is **never** copied into an audit payload nor surfaced in the acceptances list view (export only, as a column header, never the text content alongside PII).

---

## 1. Enums (additive)

```prisma
/// Feature 023 — the declared age band of a consent subject (FR-002). UNDER_13 / AGE_13_17
/// are MINOR bands (the under-18 enforcement input); ADULT / UNKNOWN are non-minor. The band
/// is the enforcement input; the optional DOB is minimized evidence (never the input).
enum ConsentAgeBand {
  UNDER_13
  AGE_13_17
  ADULT
  UNKNOWN
}

/// Feature 023 — the verification step of a guardian ceremony (FR-004). PENDING = started, not
/// yet verified (default-deny — keeps the minor blocked); VERIFIED = the guardian's consent is
/// verified for the version (unblocks the minor); REJECTED = verification failed (stays blocked).
enum GuardianVerificationStatus {
  PENDING
  VERIFIED
  REJECTED
}
```

- **Minor bands.** `UNDER_13` and `AGE_13_17` map to `isMinor = true` (the `MINOR_BANDS` set in `consent-minor.service.ts`); `ADULT`/`UNKNOWN` map to `isMinor = false`. `UNKNOWN` is treated as non-minor — opt-in enforcement means a declared `UNKNOWN` does NOT gate (only an affirmatively-declared minor band does).

---

## 2. `SubjectAgeProfile` — the org's declared age band (FR-001/FR-002; US2)

```prisma
model SubjectAgeProfile {
  id             String @id @default(uuid())
  organizationId String // tenant boundary (Article VII)

  /// The stable resolved subject key ('acct:<id>' | 'guest:<id>') — matches ConsentRecord.subjectKey.
  subjectKey       String
  subjectType      AuditActorType // ACCOUNT | GUEST (the data principal)
  subjectAccountId String? // set when subjectType = ACCOUNT
  subjectGuestId   String? // set when subjectType = GUEST

  ageBand     ConsentAgeBand // the declared band (the enforcement input, FR-002)
  isMinor     Boolean        // derived under-18 flag (UNDER_13 | AGE_13_17 ⇒ true)
  dateOfBirth DateTime?      // OPTIONAL minimized evidence — never the enforcement input, never audited

  declaredByAccountId String // attribution — the acting Owner/Admin (feature 001)
  correlationId       String // Article XIII; flows from x-correlation-id

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt // bumped on re-declaration (mutable upsert)

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)

  @@unique([organizationId, subjectKey])     // one profile per subject; re-declare = idempotent upsert
  @@index([organizationId, isMinor])         // the gate's minor-status lookup
  @@map("subject_age_profile")
}
```

- **Role.** The org's declaration of one consent subject's age band. The `(organizationId, subjectKey)` unique key makes re-declaration an idempotent upsert (`declareSubjectAge` `upsert`) — a second call with a different band overwrites and bumps `updatedAt`.
- **Tenant-scoping field:** `organizationId`. The same `subjectKey` in two orgs is two independent profiles (the tenant-isolation spec proves declaring a band in org A leaves org B's profile untouched).
- **Mutability:** intentionally MUTABLE (no append-only trigger) — the rights-request/breach-incident precedent.
- **Key invariant:** `isMinor` is derived server-side from `ageBand` at declaration time (`MINOR_BANDS.has(dto.ageBand)`) — never client-supplied — so an org cannot assert "not a minor" by sending an `isMinor:false` flag for a minor band.

---

## 3. `GuardianConsentVerification` — the verifiable parental-consent ceremony (FR-003…FR-005; US1/US3)

```prisma
model GuardianConsentVerification {
  id             String @id @default(uuid())
  organizationId String // tenant boundary (Article VII)

  /// The MINOR subject this guardian ceremony is for ('acct:<id>' | 'guest:<id>').
  subjectKey       String
  subjectType      AuditActorType // ACCOUNT | GUEST (the minor data principal)
  subjectAccountId String?
  subjectGuestId   String?

  policyId        String // the logical ConsentPolicy (denormalized for evidence queries)
  policyVersionId String // the EXACT version this verification pins to (version-pinned, FR-003)

  // --- The guardian acting party (FR-004) — DISTINCT from the subject. ---
  guardianActorType    AuditActorType // ACCOUNT | GUEST | SYSTEM
  guardianAccountId    String?
  guardianGuestId      String?
  guardianRelationship String? // PII-free relationship label (e.g. 'PARENT' | 'GUARDIAN')

  status     GuardianVerificationStatus @default(PENDING) // PENDING | VERIFIED | REJECTED (FR-004)
  method     String? // PII-free verification method/step label (e.g. 'MANUAL_ATTESTATION')
  verifiedAt DateTime? // set on the PENDING → VERIFIED transition; NEVER cleared (FR-005)

  declaredByAccountId String // attribution — the acting Owner/Admin who ran the ceremony
  correlationId       String // Article XIII

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  organization  Organization         @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  policy        ConsentPolicy        @relation(fields: [policyId], references: [id])
  policyVersion ConsentPolicyVersion @relation(fields: [policyVersionId], references: [id])

  @@unique([organizationId, subjectKey, policyVersionId])         // one ceremony per (org, subject, version) → duplicate start = 409
  @@index([organizationId, subjectKey, policyVersionId, status])  // the gate's hot path (a VERIFIED row for the version)
  @@map("guardian_consent_verification")
}
```

- **Role.** The verifiable parental-consent ceremony for a declared minor, VERSION-PINNED to the exact `ConsentPolicyVersion`. A `VERIFIED` row for `(org, subjectKey, policyVersionId)` is the ONLY thing that unblocks the minor's consent for that version.
- **Tenant-scoping field:** `organizationId`. Reached only via `TenantPrismaService` on the admin plane and via an explicit org filter on the gate.
- **Append-only + state-guarded** (the DB trigger — see §6):
  - `DELETE` → `RAISE EXCEPTION` (no delete).
  - `OLD.status = 'VERIFIED' AND NEW.status <> 'VERIFIED'` → `RAISE EXCEPTION` (no revert from VERIFIED).
  - `OLD.verifiedAt IS NOT NULL AND NEW.verifiedAt IS NULL` → `RAISE EXCEPTION` (verifiedAt never cleared).
- **Lifecycle (state machine):** `PENDING` (start) → `VERIFIED` (sets `verifiedAt = now()`, terminal) | `REJECTED` (stays blocked). `completeGuardianVerification` is idempotent (re-completing to the SAME status returns the current row) and refuses an application-level revert of a `VERIFIED` row (`409 GUARDIAN_VERIFICATION_CONFLICT`) before the DB trigger is the backstop.
- **Guardian = acting party (FR-004):** `guardianActorType`/`guardianAccountId`/`guardianGuestId` model the guardian distinct from the subject (the 012 actor!=subject pattern); `guardianRelationship` + `method` are PII-free labels.
- **Key invariants:**
  - **Version-pin:** the `@@unique([organizationId, subjectKey, policyVersionId])` + the gate's `policyVersionId` filter mean a ceremony for a DIFFERENT version never unblocks the effective version (US1 VERSION-PINNED test).
  - **Idempotent start:** a second start for the same `(org, subject, version)` hits the unique constraint → `P2002` → `409`.

---

## 4. `ConsentRecord` — additive acknowledgment provenance (FR-008; US4)

Three additive **nullable** columns on the existing immutable `ConsentRecord` (012). No structural change; covered by the existing 009 `consent_record` append-only trigger.

```prisma
model ConsentRecord {
  // … existing 012 fields unchanged …

  // --- Feature 023 — acknowledgment provenance (additive, OPTIONAL, null-safe for legacy
  // rows). Captured at accept time onto the immutable record. The raw acknowledgmentText is
  // retained for evidence but is NEVER copied into an audit payload. ---
  presentedLocale      String? // the locale the notice was presented in (e.g. 'en' | 'hi')
  acknowledgmentText   String? // the exact acknowledgment label/text the subject affirmed
  acknowledgmentMethod String? // how it was acknowledged (e.g. 'CHECKBOX' | 'TYPED' | 'CLICK')

  // … existing relations / @@index / @@map("consent_record") unchanged …
}
```

- **Role.** Stronger DPDP-s.6 evidence of exactly what the subject affirmed, in which locale, by which method.
- **Null-safe:** all three are optional; legacy accept rows show `null` (US4-AS2 / the provenance spec asserts `presentedLocale`/`acknowledgmentText`/`acknowledgmentMethod` are `null` for a no-provenance accept).
- **Captured at accept:** `ConsentSessionService.createRecord` spreads each field only when defined (`...(input.presentedLocale !== undefined ? { presentedLocale } : {})`), threaded from the additive optional `AcceptConsentDto` fields.
- **Surfacing (FR-008):** the acceptances list / item DTO (`ConsentAcceptanceItemDto`) surfaces `presentedLocale` + `acknowledgmentMethod` (null-safe); the CSV export adds `presentedLocale`/`acknowledgmentMethod` columns. The raw `acknowledgmentText` is **intentionally NOT** surfaced in the list/item view (retained on the record only).
- **Key invariant — no PII in audit:** the `consent.accepted` event NEVER carries `acknowledgmentText` (the provenance spec asserts `JSON.stringify(newValue/oldValue)` does not contain the ACK text).

---

## 5. `Organization` back-relations (additive only)

```prisma
model Organization {
  // … existing fields/relations unchanged …
  subjectAgeProfiles           SubjectAgeProfile[]
  guardianConsentVerifications GuardianConsentVerification[]
}
```

`ConsentPolicy` and `ConsentPolicyVersion` additionally gain a `guardianVerifications GuardianConsentVerification[]` back-relation (additive). No other existing model is touched.

---

## 6. Migration & constraints

- One additive migration `packages/database/prisma/migrations/023_consent_minors_provenance/migration.sql` (next in the sequence after 020). Adds the two enums, the two models, the three nullable `consent_record` columns, and the `Organization`/`ConsentPolicy`/`ConsentPolicyVersion` back-relations.
- Non-declarative constraint in `prisma/migrations-extra/append_only.sql` (Article XVI — Prisma cannot express a state-guard trigger declaratively): the `guardian_verification_immutable()` function + the `guardian_verification_no_revert BEFORE UPDATE OR DELETE` trigger on `guardian_consent_verification`. Guarded by `to_regclass('public.guardian_consent_verification') IS NOT NULL` so it is a no-op until 023 has created the table, and binds thereafter. `subject_age_profile` gets **NO trigger** (intentionally mutable).
- After the schema change: `pnpm --filter @repo/database migrate:dev -- --name 023_consent_minors_provenance`, apply the migrations-extra triggers to the test DB, regenerate the client (`postinstall`), then regenerate + commit the API contract (`pnpm --filter @repo/api-client generate`).
