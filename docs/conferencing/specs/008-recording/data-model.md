# Data Model: Recording & Playback (feature 008)

**Additive only.** New models attach to a feature-004 `MediaSession` (the room) and
reuse feature-001's `AuditActorType` for actor columns, mirroring 005
(`ScreenShareEvent`), 006 (`ChatMessage`/`ChatModerationEvent`), and 007
(`BreakoutEvent`). **No feature-001..007 model is rewritten** — only:

1. `MediaSession.recordingActive` (the boolean 004 **reserved** for this feature) is
   now **driven** by this feature, and
2. an additive `MediaSession.activeRecordingId` pointer is added (the guarded
   one-active-recording target — the 005 `ScreenShareState.activeShareEventId`
   pattern), plus
3. additive back-relations on `Organization` and `MediaSession`.

Source-of-truth schema: `packages/database/prisma/schema.prisma`. The recorded **media
bytes** live in the object store (filesystem-fallback in dev/tests, S3 in prod); the DB
holds **metadata + storage references + access/custody records only** — never a copy of
the media (Article IX).

---

## Enums (new)

```prisma
/// A recording segment's lifecycle (Key Entity "Recording"; FR-005/FR-010/FR-020).
/// Server-authoritative. PENDING (start authorized, egress starting) → ACTIVE
/// (capturing; indicator shown) → FINALIZED (stopped, media stored, contentHash
/// computed) | FAILED (egress/finalize could not produce a usable recording —
/// never a silent success, FR-005/SC-013) | DELETED_BY_RETENTION (media deleted on
/// schedule; the record/contentHash/custody survive, FR-022).
enum RecordingStatus {
  PENDING
  ACTIVE
  FINALIZED
  FAILED
  DELETED_BY_RETENTION
}

/// Why a recording stopped (FR-005/US1-AS6). Carried on the stop event + record.
enum RecordingStopReason {
  HOST_STOPPED         // the host explicitly stopped (US1-AS3)
  HOST_DISCONNECT      // the host's connection dropped; server-authoritative finalize (Edge Cases)
  SESSION_ENDED        // the meeting/session ended while recording (Edge Cases)
  EGRESS_FAILED        // the media service could not produce/finalize → FAILED (Edge Cases/SC-013)
  SYSTEM               // any other system-triggered stop
}

/// The capability a signed access URL grants (FR-012/FR-013). Single-recording-scoped.
enum RecordingAccessCapability {
  VIEW       // play back (stream)
  DOWNLOAD   // download the media
}

/// The append-only recording-access event type (FR-013, US3/US6). issuance of a URL,
/// and each use of a URL (view|download), plus a denied access attempt (default-deny).
enum RecordingAccessEventType {
  URL_ISSUED      // a signed access URL was issued (who/recording/when, FR-013)
  VIEWED          // a URL was used to view/stream (FR-013)
  DOWNLOADED      // a URL was used to download (FR-013)
  ACCESS_DENIED   // a non-permitted access attempt was blocked (default-deny, FR-011/US7)
}

/// The append-only recording lifecycle / custody / timeline-feeding event type
/// (FR-017/FR-026, US4). OPEN enum: a V2 transcript/derived-asset event type
/// (e.g. TRANSCRIPT_ATTACHED) attaches additively WITHOUT reshaping the model
/// (FR-029) — the 005/006/007 open-enum extensibility pattern. start/stop are
/// recording-level; consent_decision is per-start; retention_deleted/legal_hold_*
/// /integrity_* are custody; *_denied are default-deny denials.
enum RecordingLifecycleEventType {
  STARTED                 // recording began (carries who + the consent-gate outcome ref)
  STOPPED                 // recording stopped (reason in payload) + finalized
  FINALIZED               // media stored + contentHash computed (carries contentHash)
  FAILED                  // egress/finalize failed → FAILED (Edge Cases/SC-013)
  CONSENT_GATE_DECISION   // the consent-gate outcome at start (satisfied/not, FR-008)
  RETENTION_DELETED       // media deleted on schedule (policy applied, FR-020)
  LEGAL_HOLD_SUPPRESSED   // a due deletion was suppressed by a legal hold (FR-021)
  LEGAL_HOLD_APPLIED      // a legal hold was placed (honored from the 014 seam, FR-021)
  LEGAL_HOLD_LIFTED       // a legal hold was lifted (recording eligible again, FR-021)
  INTEGRITY_VERIFIED      // a re-hash matched the contentHash (FR-016)
  INTEGRITY_MISMATCH      // a re-hash did NOT match — tamper/corruption detected (FR-016)
  START_DENIED            // an unauthorized start was blocked (default-deny, FR-001/US7)
  STOP_DENIED             // an unauthorized stop was blocked (default-deny, FR-001/US7)
}
```

> **Reused enum:** `AuditActorType` (`ACCOUNT | GUEST | SYSTEM`, feature 001) for every
> actor column — never re-declared (the 005/006/007 rule).

---

## Model: `Recording`

The captured segment of a session's media (Key Entity "Recording (Recording Segment)").
One-to-many with `MediaSession` (a session may be recorded in **multiple segments**,
FR-004). Tenant-scoped. The unit access / integrity verification / retention / custody
act on.

```prisma
model Recording {
  id             String @id @default(uuid())
  organizationId String // tenant boundary (FR-025)
  mediaSessionId String // the 004 room this segment was captured from
  meetingId      String // denormalized for the per-meeting library/timeline (013) without a join

  status RecordingStatus @default(PENDING) // lifecycle (FR-005/FR-010/FR-020)

  // Lifecycle attribution (FR-024). startedBy is the authorizing host; stoppedBy is
  // the host OR null/system for an automatic stop (HOST_DISCONNECT/SESSION_ENDED).
  startedByActorType AuditActorType // ACCOUNT | GUEST | SYSTEM
  startedByAccountId String?
  startedByGuestId   String?
  startedAt          DateTime  @default(now())
  stoppedByActorType AuditActorType? // null while ACTIVE
  stoppedByAccountId String?
  stoppedByGuestId   String?
  stoppedAt          DateTime?
  stopReason         RecordingStopReason? // why it stopped (FR-005)
  segmentSequence    Int             @default(0) // 0-based segment index within the session (stable ordering, FR-004)

  // Media production seam (004 egress, C5/IP-1). The egress handle while ACTIVE; the
  // token itself is NEVER stored (the 004/005 rule) — only an opaque handle ref.
  egressHandle String? // opaque SFU egress handle while ACTIVE; null when finalized/failed
  durationMs   Int? // captured duration, set at finalize (from stopEgress)

  // Storage reference (C2/IP-2). The media bytes live in the object store; the DB holds
  // the org-namespaced key + which backend. CLEARED on retention deletion (FR-022) —
  // the record survives, the pointer to gone media is nulled.
  storageBackend String? // 'filesystem' | 's3' (the ObjectStoragePort binding that holds it)
  storageKey     String? // org-namespaced key: org/<orgId>/recording/<recordingId>/seg<seq>; null until finalized / after deletion
  sizeBytes      Int? // stored media size, set at finalize

  // Tamper-evidence (C3/IP-3). SHA-256 of the PLAINTEXT media, computed at finalize.
  // IMMUTABLE once set (append-only by service convention; DB-hardened by 009). The
  // contentHash SURVIVES media deletion (FR-022) — it is the proof of what existed.
  contentHash         String? // sha256 hex; null until FINALIZED; never re-written
  integrityVerifiedAt DateTime? // last successful re-hash match (FR-016)
  integrityMismatch   Boolean   @default(false) // true once a re-hash mismatch is detected (FR-016, tamper)

  // Retention & legal hold (C4/IP-5; value via the 014 RecordingRetentionPolicyPort).
  // retentionDueAt is computed = meeting endedAt + the org/per-vertical window; null
  // until the meeting ends (a live recording is never due, Article X). legalHold
  // suppresses deletion (FR-021). deletedAt/deletionReason record the retention delete.
  retentionPolicyApplied String? // a label/id of the policy applied (for the record, FR-015/FR-022)
  retentionDueAt         DateTime? // delete-after time; the sweeper buckets by this (Article X)
  legalHold              Boolean   @default(false) // when true, retention deletion is suppressed (FR-021)
  deletedAt              DateTime? // media-deletion time (retention); null = media present
  deletionReason         String? // 'RETENTION_EXPIRY' (extensible)

  // Niche defaults snapshot (011 seam, FR-027) — the audience/record-by-default/notice
  // resolved at start, recorded for the audit/explainability. PII-free.
  appliedTemplateConfig Json? // { recordByDefault, playbackAudience, retentionDefaultDays, consentNoticeKey }

  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt
  correlationId String // the start correlation id (Article XIII); flows to the audit event

  organization Organization            @relation(fields: [organizationId], references: [id])
  mediaSession MediaSession            @relation(fields: [mediaSessionId], references: [id], onDelete: Cascade)
  grants       RecordingAccessGrant[]
  accessEvents RecordingAccessEvent[]
  events       RecordingLifecycleEvent[]

  @@index([organizationId, meetingId, createdAt(sort: Desc)]) // the admin recording library (FR-014/US6)
  @@index([organizationId, mediaSessionId]) // per-session segments
  @@index([status, retentionDueAt]) // the retention sweeper's due-row claim (Article X/IP-5)
  @@index([mediaSessionId, status]) // active-recording lookup at start/stop (one-active, IP-4)
}
```

**State machine (`RecordingStatus`):**

```
PENDING ──(egress started, indicator broadcast)──▶ ACTIVE
ACTIVE  ──(stop: host/disconnect/session-end → finalize: store + hash)──▶ FINALIZED
ACTIVE  ──(egress/finalize failure)──────────────────────────────────▶ FAILED
PENDING ──(egress could not start)───────────────────────────────────▶ FAILED
FINALIZED ──(retention deletion: media deleted, record kept)─────────▶ DELETED_BY_RETENTION
```

- A start is a **guarded compare-and-set** on the room's active-recording pointer
  (IP-4): if `MediaSession.activeRecordingId` is already set, a second concurrent start
  is a no-op / `409 RECORDING_ALREADY_ACTIVE` (two concurrent starts converge to **one**
  active recording). `start → stop → start` produces **distinct** `Recording` rows
  (incrementing `segmentSequence`, FR-004).
- A stop on a non-`ACTIVE` recording is an idempotent no-op (duplicate stop) or
  `409 RECORDING_NOT_ACTIVE` (Article XII).
- `FINALIZED`/`FAILED`/`DELETED_BY_RETENTION` are terminal for the segment;
  `contentHash` and the lifecycle/custody record are **append-only** thereafter — there
  is **no application code path** that edits or deletes a finalized recording's integrity
  fields or a `RecordingLifecycleEvent`/`RecordingAccessEvent` row (append-only by service
  convention; DB-hardened by feature 009's BEFORE UPDATE/DELETE triggers). The only
  state transition out of `FINALIZED` is the server-authoritative retention delete (media
  removed → `DELETED_BY_RETENTION`; the record/`contentHash`/custody survive, FR-022).

---

## Model: `RecordingAccessGrant`

A signed, expiring, role-scoped capability to play back or download **one** recording
(Key Entity "Recording Access Grant / URL"). The durable record that a URL was issued;
the default-deny basis on which a permitted user obtains the media. Tenant-scoped. The
signed token itself is **never stored** (only its hash, the 002 join-link rule), so a
leaked DB row cannot be replayed as a URL.

```prisma
model RecordingAccessGrant {
  id             String @id @default(uuid())
  organizationId String // tenant boundary (FR-025)
  recordingId    String // the single recording this capability is scoped to (FR-012)

  // The granted/accessing identity (001), mirroring ParticipantMediaState/roster keys.
  granteeActorType AuditActorType // ACCOUNT | GUEST (never SYSTEM — system does not view)
  granteeAccountId String?
  granteeGuestId   String?
  granteeRole      String // resolved role at issuance: HOST|ADMIN|AUDITOR|... (for the record/audit)

  capability RecordingAccessCapability // VIEW | DOWNLOAD (FR-012)

  // The signed-URL token (HS256, existing TokenService key, IP-7). Only the HASH is
  // stored; the raw token lives only in the issued URL. Time-limited (FR-012).
  tokenHash String   @unique // SHA-256 of the signed access token
  issuedByAccountId String // the actor who requested issuance (FR-013) — the same as grantee for self-access
  issuedAt  DateTime @default(now())
  expiresAt DateTime // issuedAt + RECORDING_ACCESS_URL_TTL_SEC (FR-012); after this the URL grants nothing
  revokedAt DateTime? // optional early revoke (e.g. access withdrawn)

  createdAt     DateTime @default(now())
  correlationId String // the issuance correlation id (Article XIII)

  organization Organization @relation(fields: [organizationId], references: [id])
  recording    Recording    @relation(fields: [recordingId], references: [id], onDelete: Cascade)

  @@index([organizationId, recordingId, issuedAt(sort: Desc)]) // a recording's issued grants (US6 access log)
  @@index([expiresAt]) // optional expiry housekeeping
}
```

**Access state machine:** `issued (ACTIVE until expiresAt) → used (view|download — the
grant stays valid until expiry; each use is logged) → expired (after expiresAt — grants
nothing; a fresh, re-authorized, re-logged request is required, FR-012) | revoked`.

---

## Model: `RecordingAccessEvent`

The append-only record of a recording **access** (Key Entity "Recording Access Event") —
the **issuance** of a URL, each **use** (view|download), and a **denied** access attempt.
Builds the recording's access history / part of its chain-of-custody. Written in the same
handler as the `AuditRecorder` event (same `correlationId`). Append-only.

```prisma
model RecordingAccessEvent {
  id             String @id @default(uuid())
  organizationId String // tenant boundary (FR-025)
  recordingId    String // the accessed recording
  meetingId      String // denormalized for the per-meeting timeline (013)

  eventType RecordingAccessEventType // URL_ISSUED | VIEWED | DOWNLOADED | ACCESS_DENIED (FR-013)

  // Accessing identity (FR-013/FR-024).
  actorType AuditActorType // ACCOUNT | GUEST (SYSTEM does not access)
  actorAccountId String?
  actorGuestId   String?
  actorRole      String? // resolved role at access (for the access-log view, US6)

  capability RecordingAccessCapability? // VIEW|DOWNLOAD for issue/use; null for a generic denial
  grantId    String? // the RecordingAccessGrant this use exercised (null for a denial / pre-issue)
  reason     String? // denial reason for ACCESS_DENIED ('not_permitted'|'expired'|'forged'|'deleted_by_retention')

  createdAt     DateTime @default(now())
  correlationId String // flows to logs + the AuditRecorder event (Article XIII)

  organization Organization @relation(fields: [organizationId], references: [id])
  recording    Recording    @relation(fields: [recordingId], references: [id], onDelete: Cascade)

  @@index([organizationId, recordingId, createdAt]) // the per-recording access log (US6/FR-014)
  @@index([organizationId, meetingId, createdAt]) // per-meeting timeline (013)
}
```

---

## Model: `RecordingLifecycleEvent`

The append-only lifecycle / custody / timeline-feeding record (Key Entity "Recording
Audit / Custody Record"). Written in the **same handler** as the `AuditRecorder` event
(same `correlationId`); the row feeds the 013 timeline, the audit event is the
tamper-evident record (the 005/006/007 split). Records **facts, never media content**.
Carries the `contentHash` on the `FINALIZED` event and the before/after on legal-hold /
consent / integrity events. **Append-only** (no update/delete code path; DB-hardened by
009).

```prisma
model RecordingLifecycleEvent {
  id             String @id @default(uuid())
  organizationId String // tenant boundary (FR-025)
  recordingId    String // the recording this event concerns
  mediaSessionId String // denormalized for the session timeline (013) without a join
  meetingId      String // denormalized for the per-meeting timeline (013)

  eventType RecordingLifecycleEventType // the trust-relevant action (FR-017/FR-026)

  // Actor (FR-024) — the resolved identity that acted, or SYSTEM for a scheduled
  // deletion / a server-authoritative stop. Mirrors the AuditEvent actor columns.
  actorType      AuditActorType // ACCOUNT | GUEST | SYSTEM
  actorAccountId String?
  actorGuestId   String?

  // Custody/explainability detail (FR-015/FR-026) — PII-free, NEVER media content.
  contentHash   String? // set on FINALIZED (the integrity proof the 009 chain protects, FR-015)
  stopReason    String? // set on STOPPED/FAILED (HOST_STOPPED|HOST_DISCONNECT|SESSION_ENDED|EGRESS_FAILED)
  consentOutcome String? // set on CONSENT_GATE_DECISION ('ALLOWED'|'BLOCKED'|'HOLD', FR-008)
  reason        String? // denial/suppression reason ('not_permitted'|'consent_not_satisfied'|'legal_hold'|...)

  previousValue Json? // before, for LEGAL_HOLD_* / status changes — PII-free
  newValue      Json? // after / detail ({ retentionPolicyApplied }, { integrityMismatch }, { attemptedAction }) — PII-free

  createdAt     DateTime @default(now())
  correlationId String // flows to logs + the AuditRecorder event (same id, Article XIII)

  organization Organization @relation(fields: [organizationId], references: [id])
  recording    Recording    @relation(fields: [recordingId], references: [id], onDelete: Cascade)

  @@index([organizationId, mediaSessionId, createdAt]) // the session recording timeline (013)
  @@index([organizationId, meetingId, createdAt]) // the per-meeting timeline (013)
  @@index([recordingId, eventType, createdAt]) // a recording's custody history view (US4/US6)
}
```

---

## Changes to existing models (additive)

### `MediaSession` (feature 004) — drive the reserved flag + add the active pointer

`recordingActive` already exists (004 reserved it). **No column is rewritten**; this
feature becomes its writer. **One additive field** is the guarded one-active-recording
pointer (IP-4), mirroring 005's `ScreenShareState.activeShareEventId @unique`:

```prisma
// ADD to model MediaSession (additive; the 005 activeShareEventId pattern):
  activeRecordingId String? @unique // → the current ACTIVE Recording; null = not recording (one-active, IP-4)

// ADD back-relations to model MediaSession (additive):
  recordings Recording[] // feature 008 — the segments captured from this room
```

> `recordingActive` (the boolean) is the **broadcast** truth (cheap to read for the
> indicator + the 005/007 read-through seams); `activeRecordingId` is the **guarded
> pointer** for the one-active-recording compare-and-set. They are set/cleared together
> in the same start/stop transaction. The 005 `ShareRecordingPort` / 007
> `RecordingInheritancePort` reads can now be bound to the REAL `recordingActive` (the
> stub→real replacement, IP-8).

### `Organization` (feature 001) — back-relations only

```prisma
// ADD to model Organization (additive back-relations, feature 008):
  recordings               Recording[]
  recordingAccessGrants    RecordingAccessGrant[]
  recordingAccessEvents    RecordingAccessEvent[]
  recordingLifecycleEvents RecordingLifecycleEvent[]
```

No other feature-001..007 model changes.

---

## Tenant scoping (Article VII)

Add the four new models to `TENANT_OWNED_MODELS` in `packages/database/src/tenant.ts`
(the additive 005/006/007 pattern) so the tenant client auto-injects `organizationId`
into every where/data:

```ts
// Feature 008 — recording & playback (Article VII).
'Recording',
'RecordingAccessGrant',
'RecordingAccessEvent',
'RecordingLifecycleEvent',
```

- **Public surfaces** (host start/stop, participant recording-state read, access-URL
  issue, the signed media serve) use the **org-claim-scoped in-handler token** pattern
  (the 004 split — the `meeting_host`/`guest_session` token carries the org claim; the
  service scopes by it) — not `@OrgScoped`.
- **Admin surfaces** (recording library + access-log read) use **`@OrgScoped` +
  `@RequirePermission` + `TenantPrismaService`** (the 006 chat-export pattern).
- The storage **object key** is org-namespaced (`org/<organizationId>/...`) so a key can
  never address another org's media, and the **signed URL** carries + the serve endpoint
  re-verifies the `organizationId` claim — tenant isolation holds at the DB, the storage,
  and the URL (FR-025/SC-012). A recording/grant/event in another org is `NOT_FOUND`
  (indistinguishable, the 004 pattern).

---

## Retention due-time + legal-hold predicate (pure, mirrors feature 006)

`recording-retention-policy.port.ts` exposes the same pure-function shape 006 uses
(`computeRetentionDueAt` / `isRetentionDue`), renamed for recordings — no side effects,
the rule the sweeper enforces (Article X):

```ts
// recording is due iff FINALIZED AND retentionDueAt set + in the past AND NOT legalHold.
isRecordingRetentionDue(rec, now): boolean
  = rec.status === 'FINALIZED'
    && !rec.legalHold
    && rec.retentionDueAt !== null
    && rec.retentionDueAt <= now;

// delete-after time = the policy's retainUntil (= meeting endedAt + window); null while live.
computeRecordingRetentionDueAt({ meetingEndedAt, retainUntil }): Date | null
  = meetingEndedAt === null ? null : retainUntil;
```

The `RecordingRetentionPolicyPort` returns `{ retainUntil: Date | null; legalHold:
boolean }` (the 006 contract); `DefaultRecordingRetentionPolicyAdapter` returns
meeting-end + the per-vertical default (env) + `legalHold:false`. 014 replaces the
binding without an interface change.

---

## Migration

One additive migration: `pnpm --filter @repo/database migrate:dev -- --name recording`.

**Ordering constraint (Article XVI):** `Recording` FKs `MediaSession` (004) and the
lifecycle/access rows use `AuditActorType` (001), and `MediaSession.activeRecordingId`
references `Recording`, so the migration's timestamp prefix MUST sort **after** 004's
`20260611150602_media_session` **and** after the latest existing migration
`20260612010000_breakouts`. File it as **`20260612020000_recording`** (or later) and
verify with a fresh-DB `prisma migrate deploy` of all migrations in order. No
non-declarative SQL is required for 008 — the append-only enforcement on the
`Recording` integrity fields / `RecordingLifecycleEvent` / `RecordingAccessEvent` is
feature 009's BEFORE UPDATE/DELETE trigger work (noted in
`migrations-extra/append_only.sql`); these rows are append-only/immutable by **service
convention** now (no code path mutates a finalized recording's `contentHash`/lifecycle —
the 005 `ScreenShareEvent` / 006 `ChatMessage` precedent).

---

## Extensibility — transcript / derived assets (V2, FR-029)

The metadata accommodates a later transcript/derived-asset association **without
reshaping** the recording/access/retention model:

- `RecordingLifecycleEventType` is an **open enum** — a future `TRANSCRIPT_ATTACHED`
  value adds additively (the 005/006/007 reserved-V2-event-type pattern).
- A future `RecordingDerivedAsset` table can FK `Recording` (`recordingId`) and **reuse**
  the same `ObjectStoragePort`, signed-access-URL, and retention machinery — no change to
  `Recording` / `RecordingAccessGrant` / `RecordingAccessEvent`.
- `Recording.appliedTemplateConfig` (Json) already accommodates future niche-supplied
  transcript/audience settings without a column add.

**No transcript / search / clip table, field, or surface ships at MVP/V1** (FR-029/
SC-016) — only the design accommodation above.
