# Phase 1 — Data Model: Meeting Access Hardening (028)

All changes are **additive** to `packages/database/prisma/schema.prisma` and **backward-compatible**: every new `JoinLink` column is nullable (or `@default(false)`), so a legacy passcode-less / unbound link has every access-hardening field empty and the new gates null-guard to a no-op (FR-009). One versioned migration — `packages/database/prisma/migrations/20260620121104_028_meeting_access_hardening/` — plus the hand-appended append-only triggers in `prisma/migrations-extra/append_only.sql`. Conventions match the existing schema: uuid PK `@default(uuid())`, `organizationId String` tenant column + `Organization` relation (`onDelete: Cascade`), `@@index([organizationId, …])`, `createdAt`, `@@map(...)` to the lowercase physical table where a DB trigger must bind the unquoted identifier.

**Tenant scoping rule (Article VII):** every owned model carries `organizationId`. Admin-plane reads/writes (passcode, invitee binding) go through the request-scoped `TenantPrismaService` (a foreign `:orgId`/`:meetingId` is `404` by construction). The `@Public` in-call / reconnect paths (host-grant, re-proof) use the RAW `PrismaClient` scoped by the verified token's `org` claim (the 004/005/027 media split — a guest/host token carries no `@OrgScoped` member request).

**Secret-handling rule (Article XIII / FR-001 / FR-007):** the raw passcode and the raw re-proof are NEVER stored. `MeetingPasscode.passcodeHash` / `JoinLink.passcodeHash` hold a **sha256** of the passcode (the raw is shown once at set/rotate and at link issue); `ProcessedReproof.proofHash` holds a **sha256** of the presented proof. No secret column is ever audited (the constructors in `apps/api/src/audit/meeting-access-events.ts` carry only ids/labels/state).

**Append-only rule (Article XIV / SC-003):** the two LEDGERS — `MeetingHostGrant` and `ProcessedReproof` — are tamper-evident at the DB level (triggers refuse `DELETE`; `ProcessedReproof` refuses all `UPDATE`; `MeetingHostGrant` permits ONLY the exactly-once `supersededAt`/`supersededByGrantId` stamp). The two STATE models (`MeetingPasscode`, `MeetingInvitee`) are mutable (their lifecycle is the status columns).

---

## 1. Enum (additive)

```prisma
/// The host-grant kind (FR-005, US4). CO_HOST adds a parallel host alongside the primary;
/// PRIMARY_TRANSFER moves the single primary-host role to a new grantee (the prior
/// PRIMARY_TRANSFER / initial host loses it — represented by a superseding append, never a
/// mutation).
enum MeetingHostGrantType {
  CO_HOST
  PRIMARY_TRANSFER
}
```

---

## 2. `JoinLink` — EXTENDED with the access-hardening columns (FR-002/FR-003/FR-004; US1/US2/US3)

The 002-owned `JoinLink` gains five additive, nullable/defaulted columns. The DB columns are **AUTHORITATIVE** for the passcode + binding gates — the token `bnd`/`pcr` claims (added in `token.service.ts`) are HINTS only.

```prisma
model JoinLink {
  // … existing 002 fields (id, organizationId, meetingId, occurrenceId, role,
  //   tokenHash @unique, validFrom, validUntil, revokedAt, createdByAccountId, createdAt) …

  // Feature 028 — meeting access hardening (ALL additive + nullable; backward-compatible).
  passcodeHash                 String?   // sha256 of the per-meeting passcode SNAPSHOT at issue time; null = no passcode gate on this link (US1)
  boundInviteeId               String?   // when set, this link is bound to one MeetingInvitee (US2 — anti-leak/anti-impostor)
  bindingConsumedByIdentityKey String?   // the FIRST redeeming resolvedIdentityKey (compare-and-set); a 2nd distinct identity → 403 LINK_BINDING_VIOLATION
  bindingConsumedAt            DateTime? // when the binding was first consumed
  reproofRequired              Boolean   @default(false) // a reconnecting guest must re-present the binding/passcode proof before the readmission fast-path (US3)

  boundInvitee      MeetingInvitee?    @relation("InviteeBoundJoinLink", fields: [boundInviteeId], references: [id], onDelete: SetNull)
  processedReproofs ProcessedReproof[]

  @@index([boundInviteeId])
  // … existing @@index([organizationId, meetingId]), @@index([occurrenceId]) …
}
```

- **Passcode gate (FR-002):** `JoinLinksService.verify()` reads `passcodeHash` and requires the supplied passcode to sha256-match (`passcodeMatches`). `passcodeHash` is a **snapshot taken at link-issue time** (the binding stamps the meeting's then-active hash when `withPasscode` is set), so a link minted before a rotation keeps working with the passcode that was active then (proven by the rotate test).
- **Binding gate (FR-003):** `boundInviteeId` non-null ⇒ the link is single-identity. `bindingConsumedByIdentityKey` is set by a **compare-and-set** (`enforceBinding`, a conditional `updateMany WHERE bindingConsumedByIdentityKey = null`) so two concurrent first-redeemers cannot both win; the same identity is idempotent (`ALREADY`); a different identity is a `VIOLATION` (403). Enforced at REDEMPTION (not in `verify`) because the redeemer's `resolvedIdentityKey` is only known after the guest/host is resolved.
- **Re-proof flag (FR-004):** `reproofRequired = true` ⇒ a reconnecting identity governed by this link must re-prove before the lobby fast-path re-admits.
- **Backward compatibility (FR-009):** all five fields empty on a legacy link ⇒ `verify`/`enforceBinding`/`enforceReproof` are no-ops.

---

## 3. `MeetingPasscode` — at most one active passcode per meeting (FR-001; US1)

```prisma
model MeetingPasscode {
  id             String    @id @default(uuid())
  organizationId String    // tenant boundary (FR-008)
  meetingId      String    @unique // ONE active passcode per meeting (FR-001)
  passcodeHash   String    // sha256 of the raw passcode (raw shown once, never stored)
  setByAccountId String    // the host/owner/admin who set or last rotated it
  rotatedAt      DateTime? // set on the most recent rotation (supersedes the prior hash)
  revokedAt      DateTime? // set on revoke — the gate is removed from new links
  createdAt      DateTime  @default(now())
  updatedAt      DateTime  @updatedAt

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)

  @@index([organizationId, meetingId])
  @@map("meeting_passcode")
}
```

- **Role:** the per-meeting passcode SOURCE OF TRUTH. `meetingId @unique` enforces the "at most one" invariant — a rotate is an UPDATE of the single row (new `passcodeHash`, `rotatedAt` set, `revokedAt` cleared), not a new row. Revoke sets `revokedAt`; `activeHashFor()` returns the hash only while `revokedAt IS NULL`.
- **MUTABLE** (no append-only trigger — the lifecycle is the `rotatedAt`/`revokedAt` columns). The raw passcode is enforced `>= MEETING_PASSCODE_MIN_LEN` (default 6) at set/rotate (`422 PASSCODE_TOO_SHORT`).
- **Invariant:** the link's `passcodeHash` is a snapshot of this row's hash at issue time, so revoking/rotating this row does not retroactively change already-issued links — it changes what `withPasscode` stamps onto NEW links.

---

## 4. `MeetingInvitee` — a named invitee a link is bound to (FR-003; US2)

```prisma
model MeetingInvitee {
  id                 String    @id @default(uuid())
  organizationId     String    // tenant boundary (FR-008)
  meetingId          String
  occurrenceId       String?   // per-occurrence binding (optional)
  label              String    // a non-PII handle for the invitee (e.g. "Client A")
  boundJoinLinkId    String?   @unique // the bound link (1:1); null until the link is issued
  createdByAccountId String
  revokedAt          DateTime? // set on revoke — the binding is closed for new redemptions
  createdAt          DateTime  @default(now())
  updatedAt          DateTime  @updatedAt

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  boundLink    JoinLink[]   @relation("InviteeBoundJoinLink")

  @@unique([meetingId, label]) // one invitee per label per meeting
  @@index([organizationId, meetingId])
  @@map("meeting_invitee")
}
```

- **Role:** a non-PII handle (`label`) a host issues a bound join link for. Created together with the bound link in `InviteeBindingService.createBinding` (one flow): the invitee is created, the link is issued via the 002 `JoinLinksService.issue` seam, then `JoinLink.boundInviteeId` (authoritative) + `MeetingInvitee.boundJoinLinkId` (convenience back-ref for the admin list) are stamped.
- **MUTABLE** (label edits, `revokedAt`). `@@unique([meetingId, label])` ⇒ a duplicate label is `409 INVITEE_LABEL_TAKEN` (P2002 caught). `boundJoinLinkId @unique` ⇒ one bound link per invitee.
- **Invariant:** the authoritative direction for `verify()` is `JoinLink.boundInviteeId`; the `MeetingInvitee.boundJoinLinkId` back-ref exists only for the admin read surface.

---

## 5. `MeetingHostGrant` — APPEND-ONLY in-call host-authority ledger (FR-005/FR-006; US4)

```prisma
model MeetingHostGrant {
  id             String  @id @default(uuid())
  organizationId String  // tenant boundary (FR-008)
  meetingId      String
  occurrenceId   String? // per-occurrence scope (optional)

  // The grantee — EXACTLY ONE of the two (a member account XOR a guest identity key).
  granteeAccountId           String? // a member grantee
  granteeGuestIdentityKey    String? // a guest grantee's resolvedIdentityKey (e.g. 'guest:<id>')
  granteeResolvedIdentityKey String  // the canonical resolvedIdentityKey (the role-resolution lookup key)

  grantType           MeetingHostGrantType // CO_HOST | PRIMARY_TRANSFER
  grantedByAccountId  String               // the current primary host / owner / admin who granted it
  supersededAt        DateTime?            // set EXACTLY ONCE when a later grant supersedes this one (the ONLY permitted UPDATE)
  supersededByGrantId String?              // the grant that superseded this one (audit linkage)

  correlationId String   // Article XIII; flows from x-correlation-id
  createdAt     DateTime @default(now())

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)

  @@index([organizationId, meetingId, supersededAt]) // active-grant lookup for role resolution
  @@index([organizationId, meetingId, granteeResolvedIdentityKey])
  @@map("meeting_host_grant") // MUST match the append-only trigger's unquoted identifier
}
```

- **Role:** the single `Meeting.hostAccountId` column cannot represent multiple/transferred hosts, so co-host promotion and host transfer are recorded here. A grant is **ACTIVE while `supersededAt IS NULL`**. `HostGrantService.resolvesToHost()` returns true when ANY active grant exists for the grantee identity — that is the ONE place a grant becomes `MediaParticipantRole.HOST` (consumed by `MediaService.effectiveRole` via `HOST_ROLE_PORT`).
- **APPEND-ONLY (`meeting_host_grant_append_only` trigger):** every `DELETE` is refused; an `UPDATE` is refused UNLESS it is the exactly-once supersession stamp (transitioning `supersededAt` from null and setting `supersededByGrantId`, with no other facts changed). A re-transfer of an already-superseded grant loses the conditional `updateMany WHERE supersededAt = null` race ⇒ `409 HOST_GRANT_CONFLICT`.
- **Grantee invariant:** exactly one of `granteeAccountId` XOR `granteeGuestIdentityKey`; `granteeResolvedIdentityKey` is the canonical lookup key. The grantee MUST be a live participant of the meeting's media session (`resolveGrantee` → 404 otherwise) so authority cannot be granted to an absent/foreign identity.
- **Authorization invariant (FR-005, default-deny):** only the CURRENT primary host (the 002 link host who has not been transferred away, OR the live holder of a `PRIMARY_TRANSFER` grant) may promote/transfer; a co-host is NOT a primary host. A non-host attempt → `403 HOST_ROLE_DENIED` (recorded `meeting_access.host_grant_denied`).

---

## 6. `ProcessedReproof` — APPEND-ONLY exactly-once re-proof ledger (FR-004; US3)

```prisma
model ProcessedReproof {
  id                  String   @id @default(uuid())
  organizationId      String   // tenant boundary (FR-008)
  joinLinkId          String
  resolvedIdentityKey String   // 'acct:<id>' | 'guest:<id>'
  proofHash           String   // sha256 of the presented proof (NEVER the raw proof)
  correlationId       String
  createdAt           DateTime @default(now())

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  joinLink     JoinLink     @relation(fields: [joinLinkId], references: [id], onDelete: Cascade)

  @@unique([joinLinkId, resolvedIdentityKey]) // exactly-once re-proof (idempotent, FR-004)
  @@index([organizationId, joinLinkId])
  @@map("processed_reproof") // MUST match the append-only trigger's unquoted identifier
}
```

- **Role:** the idempotency ledger for guest reconnect re-proof. When a reconnecting guest re-presents a valid binding/passcode proof on a reproof-required link, exactly ONE row is created per `(joinLinkId, resolvedIdentityKey)`. A later reconnect by the SAME identity finds the row and is honored WITHOUT a fresh proof (exactly-once, idempotent). A concurrent duplicate insert → `P2002`, caught as the idempotent no-op.
- **APPEND-ONLY (`processed_reproof_no_update` + `processed_reproof_no_delete` triggers):** all `UPDATE` and `DELETE` are refused at the DB level (tamper-evident).
- **Invariant (no bypass, SC-002):** the re-proof gate (`LobbyService.enforceReproof`) runs AFTER the unchanged room-lock check, so a locked room refuses a reconnect regardless of a valid proof (`409 ROOM_LOCKED`). `proofHash` is a sha256 — never the raw proof.

---

## 7. `Organization` back-relations (additive only)

```prisma
model Organization {
  // … existing fields/relations unchanged …
  meetingPasscodes  MeetingPasscode[]
  meetingInvitees   MeetingInvitee[]
  meetingHostGrants MeetingHostGrant[]
  processedReproofs ProcessedReproof[]
}
```

No other existing model is altered other than the five additive `JoinLink` columns (§2).

---

## 8. Migration & constraints

- One additive migration: `packages/database/prisma/migrations/20260620121104_028_meeting_access_hardening/migration.sql` (created with `--create-only`, then the triggers hand-appended, then `migrate dev`).
- Non-declarative constraints in `prisma/migrations-extra/append_only.sql` (also appended to the migration's tail so a fresh `migrate deploy` carries them):
  - `meeting_host_grant_append_only()` + trigger `meeting_host_grant_no_mutation BEFORE UPDATE OR DELETE` — refuses DELETE; refuses UPDATE except the exactly-once supersession stamp; refuses re-superseding an already-superseded grant.
  - `processed_reproof_no_update` (`BEFORE UPDATE`) + `processed_reproof_no_delete` (`BEFORE DELETE`) — the standard `audit_append_only` no-update/no-delete pair.
  - Each guards on `to_regclass('public.meeting_host_grant')` / `'public.processed_reproof')` so it is a no-op until 028's tables exist (the established additive-trigger discipline; never edit a shipped statement).
- Env additions (`apps/api/src/config/env.ts`): `MEETING_PASSCODE_MIN_LEN` (coerced int, min 1, default **6**) → `meetingPasscodeMinLen`; `MEETING_REPROOF_ENABLED` (bool, the re-proof kill-switch) → `meetingReproofEnabled`.
- After the schema change: `pnpm --filter @repo/database migrate:dev`, regenerate the client (`postinstall`), then regenerate + commit the API contract (`pnpm --filter @repo/api-client generate`).
