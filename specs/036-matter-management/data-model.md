# Phase 1 — Data Model: Matter / Case Management (036)

All changes are **additive** to `packages/database/prisma/schema.prisma` (the `Matter` block at
schema lines ~5605–5785, migration `20260620175858_036_matter_management`). **No existing model
is altered** except `Organization`, which gains additive back-relations only
(`matters`, `matterSequences`, `matterLinks`, `exhibits`, `recordingCertifications` —
schema lines 352–356). Conventions match the existing schema: uuid PK `@default(uuid())`,
`organizationId String` tenant column + `Organization` relation (`onDelete: Cascade`),
`@@index([organizationId, …])`, `createdAt`, `correlationId` on every write (Article XIII), an
explicit `@@map("snake_case")` table name where a DB trigger must reference the unquoted
identifier.

**Tenant scoping rule (Article VII):** every owned model carries `organizationId` and is read/
written only through the request-scoped `TenantPrismaService` (`tenantPrisma.tenant.*`) — a
foreign org/id is **404 by construction** (indistinguishable from nonexistent). The five models
are registered in the tenant catalog (`packages/database/src/tenant.ts` lines 333–337), so the
catalog test asserts they participate in the tenant boundary. The only raw-client (`PRISMA`)
access is the `FOR UPDATE` sequence/counter `SELECT` inside an already-resolved transaction
(scoped by the resolved `organizationId` explicitly — the 024 GST precedent, since `$queryRaw
FOR UPDATE` needs the raw client).

**PII-freeness rule (Article XIV):** no model stores a case party's name, a privileged body, or
recording content. `title` is a *business label*; `statementRef` is an *i18n key / short §65B
statement label*; the only content-derived value is a `sha256` `contentHash`. The typed
`matter-events.ts` builders carry only ids / references / a gap-free number / a contentHash.

**Append-only rule (Article XVI):** `Exhibit` (`matter_exhibit`) and `RecordingCertification`
(`recording_certification`) are EVIDENCE — they refuse any `UPDATE`/`DELETE` via DB triggers
(`packages/database/prisma/migrations-extra/append_only.sql` lines 736–771, reusing the
`audit_append_only()` RAISE — the `credit_note` / `privilege_interval_event` /
`sso_login_event` precedent). `Matter` / `MatterSequence` / `MatterLink` are deliberately
**MUTABLE** (status lifecycle / counter bump / add-remove link) and are NOT triggered.

---

## 1. Enums (additive)

```prisma
/// A matter's lifecycle (FR-001). OPEN = an active engagement; CLOSED = concluded (no further
/// links/exhibits/certifications) — a guarded transition, never reverted by this API.
enum MatterStatus {
  OPEN
  CLOSED
}

/// What a MatterLink points at (FR-002). The polymorphic target is {linkType, targetId}; each
/// target is ownership-verified through the tenant client at link time (foreign → 404).
/// SEALED_SESSION points at a 030 SealedSession; MEDIA_SESSION at a 004 MediaSession.
enum MatterLinkTargetType {
  MEETING
  RECORDING
  FILE
  MEDIA_SESSION
  SEALED_SESSION
}

/// The kind of source an Exhibit was introduced from (FR-004). The source's integrity hash is
/// snapshotted at introduction (a recording's contentHash, or a file version's contentHash).
enum ExhibitSourceType {
  RECORDING
  FILE
}
```

> Note: the Prisma enum is `MatterLinkTargetType` while the wire DTO union (`matter.dto.ts`)
> is `MATTER_LINK_TYPES` with the same five members; the mapper casts the column to the DTO type.

---

## 2. `Matter` — the org-scoped tele-law CASE aggregate (US1; FR-001/FR-002)

```prisma
model Matter {
  id             String       @id @default(uuid())
  organizationId String       // tenant boundary (FR-001)
  caseNumber      String      // client-supplied; UNIQUE per org (create idempotent, FR-001)
  referenceNumber String      // server-authoritative gap-free 'MAT/2026/000001' (per org/year)
  referenceYear   Int         // the calendar year the reference was minted under (counter scope)
  title  String               // a business label (no privileged content)
  status MatterStatus @default(OPEN)
  /// The per-matter exhibit counter — the last assigned exhibit number (FR-003). Bumped under
  /// FOR UPDATE inside the introduce transaction so concurrent introductions serialize.
  exhibitCounter Int @default(0)
  openedByAccountId String     // the Owner/Admin who created the matter (FR-008)
  closedByAccountId String?    // the actor who closed it (null while OPEN)
  closedAt          DateTime?
  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt
  correlationId String         // the create correlation id (Article XIII)

  organization   Organization             @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  links          MatterLink[]
  exhibits       Exhibit[]
  certifications RecordingCertification[]

  @@unique([organizationId, caseNumber])      // caseNumber unique per org (create idempotent, FR-001)
  @@unique([organizationId, referenceNumber]) // the reference is unique per org (gap-free, FR-001)
  @@index([organizationId, status, createdAt(sort: Desc)]) // the matters catalog (US1)
  @@map("matter")
}
```

- **Role.** The aggregate root of a tele-law engagement. The DTO adds a derived `exhibitCount`
  (a `groupBy` over `Exhibit`, not a column).
- **Append-only?** No — MUTABLE (title/status lifecycle + counter bump). No trigger.
- **Tenant field.** `organizationId`.
- **Key invariants.** `caseNumber` is unique per org → `create` is idempotent (a re-create with
  the same `caseNumber` returns the existing matter; a concurrent racer that loses the
  `@@unique` returns the committed winner, P2002-handled). `referenceNumber` is gap-free per
  `(org, year)` via `MatterSequence`. `close` is a guarded `OPEN → CLOSED` (`updateMany WHERE
  status='OPEN'`; `count !== 1` → 409 `MATTER_ALREADY_CLOSED`); a CLOSED matter refuses new
  exhibits/certifications (409 `MATTER_CLOSED`).

---

## 3. `MatterSequence` — the gap-free per-(org, year) reference counter (FR-001)

```prisma
model MatterSequence {
  id             String @id @default(uuid())
  organizationId String
  year           Int     // the calendar year the counter scopes
  lastNumber     Int    @default(0)
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  @@unique([organizationId, year])
  @@map("matter_sequence")
}
```

- **Role.** The reference counter (the 024 `InvoiceSequence` precedent). `MattersService.
  advanceSequence` locks the row `FOR UPDATE` inside the create tx so concurrent creates
  serialize (no gap, no duplicate); the row is created on first use (P2002 ⇒ another tx created
  it; retry the locked `SELECT`). `referenceNumber = MAT/${year}/${lastNumber.padStart(6,'0')}`.
- **Append-only?** No — MUTABLE (the counter advances). **Tenant field.** `organizationId`.
- **Key invariant.** `@@unique([organizationId, year])` makes one counter per org-year; the
  `FOR UPDATE` lock guarantees the gap-free `1, 2, 3, …` sequence (`INV-REFERENCE-GAP-FREE`).

---

## 4. `MatterLink` — the polymorphic evidentiary link (US1; FR-002)

```prisma
model MatterLink {
  id             String @id @default(uuid())
  organizationId String // tenant boundary (FR-002)
  matterId       String // the matter this link belongs to
  linkType MatterLinkTargetType // MEETING | RECORDING | FILE | MEDIA_SESSION | SEALED_SESSION
  targetId String               // the ownership-verified target id (the polymorphic reference)
  linkedByAccountId String       // the actor who linked it (FR-008)
  createdAt     DateTime @default(now())
  correlationId String
  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  matter       Matter       @relation(fields: [matterId], references: [id], onDelete: Cascade)
  @@unique([matterId, linkType, targetId]) // one link per (matter, target) — idempotent (FR-002)
  @@index([organizationId, matterId, createdAt])      // a matter's evidentiary set (US1)
  @@index([organizationId, linkType, targetId])       // reverse lookup (which matters reference X)
  @@map("matter_link")
}
```

- **Role.** Aggregates the case's evidentiary set. There is NO FK to the polymorphic target —
  the target is ownership-verified at link time through the tenant client
  (`assertTargetBelongsToOrg`): a foreign/unknown target is **404** (tenant isolation, SC-004),
  never linked.
- **Append-only?** No — MUTABLE (add via `addLink`; remove via `removeLink`, a delete, audited).
- **Tenant field.** `organizationId`.
- **Key invariant.** `@@unique([matterId, linkType, targetId])` makes `addLink` idempotent (a
  re-link returns the existing row; a concurrent racer that loses returns the committed winner).

---

## 5. `Exhibit` — the gap-free, append-only exhibit introduction (US2; FR-003/FR-004)

```prisma
model Exhibit {
  id             String @id @default(uuid())
  organizationId String // tenant boundary (FR-003)
  matterId       String
  exhibitNumber Int     // the gap-free, sequential per-matter exhibit number (1..N, FR-003)
  exhibitMark   String  // the rendered mark 'EX-001' (derived from exhibitNumber; the marking)
  sourceType ExhibitSourceType // RECORDING | FILE — what was introduced (FR-004)
  sourceId   String            // the recording id / file id (ownership-verified at introduce)
  /// The source's integrity hash SNAPSHOTTED at introduction (FR-004): a recording's contentHash
  /// or a file version's contentHash. IMMUTABLE (append-only). null only if the source had no hash.
  sourceContentHash String?
  title String              // a business label (no privileged content)
  introducedByAccountId String // the actor who introduced it (FR-008)
  createdAt     DateTime @default(now())
  correlationId String
  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  matter       Matter       @relation(fields: [matterId], references: [id], onDelete: Cascade)
  @@unique([matterId, exhibitNumber])                  // gap-free + unique per matter — the race guard (FR-003)
  @@index([organizationId, matterId, exhibitNumber])   // a matter's exhibit list, ordered (US2)
  @@map("matter_exhibit") // MUST match the append-only trigger's unquoted identifier
}
```

- **Role.** The per-matter exhibit *evidence* record. `exhibitNumber = Matter.exhibitCounter + 1`
  under `FOR UPDATE` on the matter row inside the introduce tx; `exhibitMark = EX-${n.padStart
  (3,'0')}`. The source hash is read through the tenant client (a recording's `contentHash`, or
  a file's CURRENT version's `contentHash`); a foreign/unknown source is **404**; a source with
  no hash snapshots `null`.
- **Append-only?** **YES** — `matter_exhibit_no_update` + `matter_exhibit_no_delete` triggers
  (`append_only.sql` 755–762). `@@map` must match the unquoted trigger identifier.
- **Tenant field.** `organizationId`.
- **Key invariants.** `INV-EXHIBIT-SEQUENTIAL-NO-GAPS` — N introductions yield `1..N`, no gaps,
  no duplicates, even under concurrency (the `FOR UPDATE` counter + the `@@unique([matterId,
  exhibitNumber])` race guard with P2002 retry). `INV-EXHIBIT-APPEND-ONLY` — a direct UPDATE or
  DELETE is DB-refused (SC-002).

---

## 6. `RecordingCertification` — the append-only §65B certification (US3; FR-005/FR-006)

```prisma
model RecordingCertification {
  id             String @id @default(uuid())
  organizationId String // tenant boundary (FR-005)
  matterId       String // the matter this certification is recorded under (US3)
  recordingId    String @unique // ONE certification per recording (FR-006)
  /// The recording's contentHash SNAPSHOTTED at certification (FR-005). IMMUTABLE (append-only).
  /// The certification holds even if the media is later deleted (the contentHash survives).
  contentHash String // sha256 hex of the certified recording's plaintext media (FR-005)
  /// The §65B statement reference (an i18n key / a short PII-free statement label) — NEVER content.
  statementRef String?
  certifiedByAccountId String // the certifier of record (FR-005)
  createdAt     DateTime @default(now())
  correlationId String
  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  matter       Matter       @relation(fields: [matterId], references: [id], onDelete: Cascade)
  @@index([organizationId, matterId, createdAt]) // a matter's certifications (US3)
  @@map("recording_certification") // MUST match the append-only trigger's unquoted identifier
}
```

- **Role.** The §65B "true & accurate electronic record" certificate, pinned to the recording's
  immutable `contentHash`. The certify gate (`CertificationService`): the recording must belong
  to the org (foreign/unknown → 404), be `FINALIZED` with a non-null `contentHash`, and have no
  `integrityMismatch` — else 409 `RECORDING_NOT_CERTIFIABLE`.
- **Append-only?** **YES** — `recording_certification_no_update` +
  `recording_certification_no_delete` triggers (`append_only.sql` 763–770).
- **Tenant field.** `organizationId`.
- **Key invariants.** `INV-CERTIFICATION-APPEND-ONLY-IMMUTABLE` — direct UPDATE/DELETE is
  DB-refused (SC-002); the stored `contentHash` equals `Recording.contentHash` at certify time
  (SC-003). `recordingId @unique` makes ONE standing certification per recording — a re-certify
  is 409 `RECORDING_ALREADY_CERTIFIED` (pre-checked, and the `@@unique` is the race guard;
  FR-006). `INV-CERTIFY-GATE` — an un-finalized / hash-less / mismatched recording cannot be
  certified.

---

## 7. Reused — `LegalHold` (014), read-only target models

- **`LegalHold` (014).** Bulk legal-hold REUSES `LegalHoldsService.place` per derived scope —
  **no new hold model, no new mechanism** (FR-007). `MatterLegalHoldService.deriveScopes` walks
  the matter's links into a de-duplicated set: each session id (from a `MEDIA_SESSION` link, a
  `RECORDING`/`SEALED_SESSION` link's `mediaSessionId`, or a `MEETING` link's media sessions)
  → a `SESSION` hold under BOTH the `RECORDING` and `CHAT` data classes; each `FILE` link →
  a `FILE` hold. Each `place` flips the in-scope `legalHold` columns the data-class sweeps read
  and emits `admin.legal_hold.placed` (so each per-scope hold is audited); `place` is idempotent.
- **Target models read-only through the tenant client.** `Meeting`, `Recording` (008,
  `contentHash`/`status`/`integrityMismatch`), `File` + `FileVersion` (010, `contentHash`),
  `MediaSession` (004), `SealedSession` (030) — read READ-ONLY for ownership verification / hash
  snapshot / scope derivation. `MatterModule` NEVER imports
  `RecordingModule`/`PrivilegeModule`/`FilesModule` (no behavior, no cycle).

---

## 8. `Organization` back-relations (additive only)

```prisma
model Organization {
  // … existing fields/relations unchanged …
  matters                 Matter[]
  matterSequences         MatterSequence[]
  matterLinks             MatterLink[]
  exhibits                Exhibit[]
  recordingCertifications RecordingCertification[]
}
```

No other existing model is touched. (The polymorphic link targets are referenced by `targetId`
without a back-relation to avoid altering `Meeting`/`Recording`/`File`/`MediaSession`/
`SealedSession`; they are queried by id through the tenant client.)

---

## 9. Migration & constraints

- One additive migration
  `packages/database/prisma/migrations/20260620175858_036_matter_management/migration.sql`
  (the five models + three enums + the `Organization` back-relations).
- Non-declarative constraint (Article XVI): the four append-only triggers on `matter_exhibit`
  and `recording_certification` live in `prisma/migrations-extra/append_only.sql` (736–771) and
  are pasted into the migration's tail. They reuse the shared `audit_append_only()` RAISE; never
  edit a shipped statement (the file itself is append-only).
- Tenant catalog: `Matter`, `MatterSequence`, `MatterLink`, `Exhibit`, `RecordingCertification`
  registered in `packages/database/src/tenant.ts` (333–337); the catalog test asserts them.
- After the schema change: `pnpm --filter @repo/database migrate:dev -- --name
  036_matter_management`, regenerate the client (`postinstall`), then regenerate + commit the API
  contract (`pnpm --filter @repo/api-client generate`).
