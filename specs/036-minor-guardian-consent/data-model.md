# Data Model: Minor & Guardian Consent

**Feature ID:** `036-minor-guardian-consent`
**Source / extends:** `apps/api/src/modules/consent` (009: `ConsentService`, `ConsentLedgerPort`,
`ConsentGateGuard`, `SubjectDataRegistry`, `CryptoShredPort`), `apps/api/src/modules/users`
(010: `ProfileService`, `UserProfile`), `apps/api/src/modules/tenants`
(006: `POLICY_CATALOG`, `PolicyRepository`), `apps/api/src/modules/auth`
(008: `Account`, `VerificationChallenge`, `Principal`).

This slice adds **two new tables** (`guardian_link`, `guardian_verification_challenge`), **one column**
(`user_profile.date_of_birth`), and **no new ledger table** — guardian consents are entries in the
existing append-only `consent_record` (009).

## Entities

### UserProfile (extended — 010)
The existing self-service profile gains the protected date-of-birth field.

| Field | Type | Notes |
|---|---|---|
| `dateOfBirth` | `date` (no time), nullable | NEW. Protected PII; captured only under the `date_of_birth` consent purpose (FR-001). Stored as a calendar date (Art. XV: no timezone drift on a birthdate). Scrubbed on erasure with the rest of the profile (D9). |

All other `UserProfile` fields are unchanged (`accountId`, `tenantId`, `displayName`, `phone`, …).

### GuardianLink (new)
The recorded, verified relationship binding a minor's account to a parent/guardian account, scoped to one
organization (FR-003, FR-011).

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope (Art. IV) |
| `guardianAccountId` | UUID | the verified guardian's account |
| `minorAccountId` | UUID | the linked child's account |
| `relationship` | string | declared relationship label (e.g. `parent`, `guardian`); bounded enum |
| `status` | string | `pending` \| `active` \| `revoked` — only `active` links are honored by the gate |
| `verifiedAt` | timestamp (UTC), nullable | set when the guardian passes the verified-contact challenge |
| `verifiedVia` | string, nullable | assurance level used at verification (`verified_contact` floor or stronger) |
| `createdAt` | timestamp (UTC) | |
| `updatedAt` | timestamp (UTC) | |
| `deletedAt` | timestamp (UTC), nullable | soft-delete (Art. IX); pseudonymized on erasure of either party (D9) |

One guardian → many wards (many rows per `guardianAccountId`); one minor may have several guardians.

### GuardianVerificationChallenge (new)
A single-use, expiring one-time challenge delivered to the guardian's already-verified contact, confirming
control of that contact at the moment of linkage/consent (FR-009, Clarification Q1). Mirrors 008's
`VerificationChallenge`.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope |
| `guardianAccountId` | UUID | the account being challenged |
| `minorAccountId` | UUID | the ward the challenge authorizes acting on |
| `purpose` | string, nullable | the consent purpose this challenge authorizes (null = linkage only) |
| `assuranceLevel` | string | `verified_contact` (floor) or a stronger configured tier |
| `tokenHash` | string | hashed single-use token (never stored cleartext, Art. V) |
| `expiresAt` | timestamp (UTC) | short TTL |
| `usedAt` | timestamp (UTC), nullable | set on successful confirmation; a used challenge cannot be replayed |
| `createdAt` | timestamp (UTC) | |

### GuardianConsentRecord (NOT a new table — a `consent_record` entry, 009)
A guardian decision is a normal append-only `consent_record` entry where `subjectId = minorAccountId`, the
acting guardian + assurance carried in the sanitized `evidence` blob (D4). No schema change to 009.
- `subjectId` = the minor (so the existing gate `isGranted(tenant, minor, purpose)` resolves it).
- `evidence` (one-way-sanitized by `sanitizeEvidence`) carries `{ guardianRef, assuranceLevel, challengeRef }`
  — identifying keys are hashed, never cleartext (009 invariant "no raw PII in the ledger").
- subject to the same grant/withdraw/expiry rules (`deriveStatus`) and the same append-only trigger.

## Value objects
- **AgeThreshold** — the policy age below which a person is a minor. Platform default `18`; tenant-raisable
  via the `minorAgeThreshold` policy; hard floor `>= 18` (FR-002, Clarification Q2). Realized as the
  `minorAgeThreshold` entry in 006's `POLICY_CATALOG` with a numeric `min: 18` validator.
- **MinorStatus** — derived, not stored: `isMinor(dateOfBirth, threshold, now) = ageYears(dob, now) < threshold`.
  An account with no recorded DOB is treated per tenant policy (default: not-a-minor for adults-only gating,
  but consent-gated flows still require an explicit decision). (FR-002)
- **AssuranceLevel** — ordered: `verified_contact` (floor) `< identity_check` (optional stronger tier). A
  guardian consent is honored only if its evidence carries at least `verified_contact` (FR-009).
- **BannedCategory** — one of the minor-banned processing categories (below). A consent purpose maps to at
  most one category; a banned-category purpose is refused for minors unconditionally (FR-006).

## Read models
- **GuardianWardView** — for a guardian: `{ minorAccountId, displayName, linkStatus, verifiedAt,
  consents: ConsentStatus[] }` — the linked child's current guardian-consent state, reusing 009's derived
  `ConsentStatus`; only for wards linked to the calling guardian (SC-005).
- **MinorStatusView** — `{ isMinor: boolean, thresholdYears: number, hasRecordedDob: boolean }` — the derived
  status surfaced to other capabilities (FR-002).

## Invariants
- **Minor status is derived, never stored** — computed on read from DOB + threshold; no persisted
  `is_minor` flag goes stale across a birthday (D2, FR-002).
- **Age threshold raise-only, floor 18** — `minorAgeThreshold >= 18`; the policy validator rejects any
  lower value (D3, FR-002).
- **Banned categories refused unconditionally for minors** — a banned-category purpose is denied for a
  minor even with a guardian grant on record; deny short-circuits *before* consent is consulted (D8,
  FR-006, SC-003).
- **Guardian consent requires a live, verified link + floor evidence** — re-checked on every gate
  evaluation; a consent whose link was revoked or that lacks `verified_contact` evidence never unlocks the
  flow (D6/D10, FR-009, SC-006).
- **Guardian consents lapse on promotion, never overwritten** — when the subject is no longer a minor, all
  guardian-acting entries cease to satisfy the gate; they remain in the append-only history and are never
  carried forward or converted into the adult's own grants (D7, FR-013).
- **No cross-family action** — a guardian acts only on minors with an `active` `GuardianLink` to them; the
  ward listing filters by `guardianAccountId` (FR-011, SC-005).
- **Tenant isolation** — every link, challenge, DOB read/write, and guardian consent filters by
  `tenantId`; cross-org access sees nothing (Art. IV, FR-011, SC-005).
- **Append-only guardian consent** — guardian entries are `consent_record` rows under the 009
  `lumen_block_mutation` trigger; a withdrawal is a new row, never an update (FR-004).
- **No raw PII in the ledger** — guardian identity in `evidence` is one-way-hashed by `sanitizeEvidence`;
  the cleartext link lives only in `guardian_link` (FR-004/FR-012).
- **Erasure preserves consent/audit history** — DOB + links are scrubbed/pseudonymized; guardian consent
  and audit entries are preserved like every consent record (D9, FR-010, SC-007).

## Domain events
Realized as append-only `AuditRecord`s today (consistent with 009's posture; outbox + subscriber a
follow-up). None carry the underlying personal data — only refs (FR-012).
- `minor.dob_recorded` / `minor.dob_changed` — DOB capture or change (no DOB value in the record).
- `guardian.linked` / `guardian.link_revoked` — guardian linkage lifecycle.
- `guardian.consent_granted` / `guardian.consent_withdrawn` — guardian grant/withdrawal (also written to
  the consent ledger via `ConsentService.record`).
- *(Outbox event `MinorPromotedToAdult` for the re-consent notification is a documented follow-up, D7.)*

## Prisma models

```prisma
// UserProfile (010) — add one column:
model UserProfile {
  // … existing fields …
  dateOfBirth DateTime? @map("date_of_birth") @db.Date // consent-gated PII (purpose: date_of_birth)
  // …
}

model GuardianLink {
  id                String    @id @default(uuid(7)) @db.Uuid
  tenantId          String    @map("tenant_id") @db.Uuid
  guardianAccountId String    @map("guardian_account_id") @db.Uuid
  minorAccountId    String    @map("minor_account_id") @db.Uuid
  relationship      String    @default("guardian")
  status            String    @default("pending") // pending | active | revoked
  verifiedAt        DateTime? @map("verified_at")
  verifiedVia       String?   @map("verified_via")
  createdAt         DateTime  @default(now()) @map("created_at")
  updatedAt         DateTime  @updatedAt @map("updated_at")
  deletedAt         DateTime? @map("deleted_at")

  @@unique([tenantId, guardianAccountId, minorAccountId])
  @@index([tenantId, guardianAccountId])
  @@index([tenantId, minorAccountId])
  @@map("guardian_link")
}

model GuardianVerificationChallenge {
  id                String    @id @default(uuid(7)) @db.Uuid
  tenantId          String    @map("tenant_id") @db.Uuid
  guardianAccountId String    @map("guardian_account_id") @db.Uuid
  minorAccountId    String    @map("minor_account_id") @db.Uuid
  purpose           String?
  assuranceLevel    String    @default("verified_contact") @map("assurance_level")
  tokenHash         String    @map("token_hash")
  expiresAt         DateTime  @map("expires_at")
  usedAt            DateTime? @map("used_at")
  createdAt         DateTime  @default(now()) @map("created_at")

  @@index([tenantId, guardianAccountId, minorAccountId])
  @@map("guardian_verification_challenge")
}
```

## Indexes
- `guardian_link` `@@unique([tenantId, guardianAccountId, minorAccountId])` — one link per (guardian, ward)
  in an org; backs the resolver's live link re-check and dedup of re-linking.
- `guardian_link` `@@index([tenantId, guardianAccountId])` — `listMyWards` for a guardian (SC-005).
- `guardian_link` `@@index([tenantId, minorAccountId])` — resolve all guardians of a minor at gate time.
- `guardian_verification_challenge` `@@index([tenantId, guardianAccountId, minorAccountId])` — locate the
  open challenge to confirm.
- Guardian consent reads reuse 009's `consent_record` `@@index([tenantId, subjectId, purpose, createdAt])`
  with `subjectId = minorAccountId`.

## Migration notes
- One additive migration: add `user_profile.date_of_birth` (nullable, `@db.Date`); create `guardian_link`
  and `guardian_verification_challenge`. No backfill (DOB starts null; existing accounts are treated as
  adults for adults-only gating until they record a DOB).
- **No `migrations-extra` change** — guardian consents land in `consent_record`, already covered by 009's
  `append_only.sql` `lumen_block_mutation` trigger; no new append-only table is introduced here.
- Seed the `minorAgeThreshold` (`'18'`), `guardianAssuranceLevel` (`'verified_contact'`), and
  `minorBannedCategoriesExtra` (`''`) policies through 006's existing `defaultPolicies()` catalog seed —
  no data migration.
