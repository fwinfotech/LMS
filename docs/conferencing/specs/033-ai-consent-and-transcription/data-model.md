# Phase 1 — Data Model: AI consent & transcription (033)

All changes are **additive** to `packages/database/prisma/schema.prisma` (migration `20260620153341_033_ai_transcription`). **No feature-001..032 model is altered** except `Organization`, `Meeting`, and `MediaSession`, which gain **additive back-relations only**. This feature is an **008/012 SIBLING** (a NEW module, not an extension of `ConsentModule`/`RecordingModule`); it OWNS the AI-transcription control plane. Conventions match the existing schema: uuid PK `@default(uuid())`, `organizationId String` tenant column + (where back-related) the `Organization` relation, `@@index([organizationId, …])`, `createdAt`/`updatedAt`, and the **encrypt-at-rest** rule below.

**Tenant scoping rule (Article VII / FR-005).** Every owned model carries `organizationId`. The `@Public` host surface reads/writes via the **raw global `PrismaClient`** scoped by an explicit `organizationId` filter resolved from the verified 002 `meeting_host` token's `org` claim (never client-asserted). The `@OrgScoped` admin LIST read goes through the request-scoped **`TenantPrismaService`** (a foreign org is empty by construction); the admin CONTENT reads delegate to the service's explicit-`organizationId`-filtered, default-deny path (a cross-org id is `NOT_FOUND`).

**Encrypt-at-rest + tamper-evidence rule (Article XIII / FR-004 / FR-008).** Transcript and summary **bytes never live in Postgres** — they live in the object store (the 008 `OBJECT_STORAGE_PORT`, AES-256-GCM, `RECORDING_ENC_KEY`) under a **DISTINCT key namespace** (`transcripts/<org>/<id>` and `summaries/<org>/<id>`). The DB holds only the lifecycle facts + the `storageKey` + a **sha256 `contentHash` over the PLAINTEXT**. The `contentHash` and the append-only event ledger **SURVIVE media deletion** (FR-006). No transcript/summary **text** is ever placed in an `AiTranscriptionEvent` row or an audit payload (PII-free, FR-008).

---

## 1. Enums (additive)

```prisma
/// AI-transcription lifecycle (FR-001/FR-003).
enum AiTranscriptionStatus {
  PENDING              // created, not yet started
  ACTIVE               // transcription is live (the mock/real ASR is producing)
  FINALIZED            // stopped + the encrypted transcript blob stored (contentHash set)
  FAILED               // the ASR/finalize failed -> never a silent success
  BLOCKED_NO_CONSENT   // the AI-consent gate did not allow -> nothing produced (FR-001)
  DELETED_BY_RETENTION // the transcript media was retention-deleted (storageKey nulled)
}

/// The append-only AI-transcription lifecycle / custody event type (FR-006/FR-008).
enum AiTranscriptionEventType {
  CONSENT_GATE_DECISION // the AI-consent gate outcome at start (ALLOWED|BLOCKED, FR-002)
  STARTED               // transcription began (after the gate passed)
  FINALIZED             // the encrypted transcript blob stored (carries contentHash)
  FAILED                // the ASR/finalize failed (never silent)
  BLOCKED_NO_CONSENT    // a start was blocked for want of AI consent (FR-001)
  SUMMARY_GENERATED     // a GENERIC/SOAP summary was produced (carries the summary contentHash)
  TRANSCRIPT_ACCESSED   // an admin/auditor read the stored transcript/summary (FR-005)
  RETENTION_DELETED     // the media was retention-deleted on schedule (FR-006)
  LEGAL_HOLD_SUPPRESSED // a due deletion was suppressed by a legal hold (FR-006)
}

/// The summary kind (FR-007). SOAP_NOTE for a THERAPY meeting; GENERIC otherwise.
enum AiSummaryType {
  GENERIC   // a generic meeting-summary draft
  SOAP_NOTE // a tele-therapy SOAP-note draft (THERAPY vertical)
}

/// The summary lifecycle (FR-007). BLOCKED_NO_CONSENT = AI consent withdrawn AFTER the
/// transcript existed, so generation refused (no summary produced).
enum AiSummaryStatus {
  PENDING            // requested, not yet produced
  FINALIZED          // the encrypted summary blob stored (contentHash set)
  FAILED             // the summarization/finalize failed
  BLOCKED_NO_CONSENT // AI consent withdrawn after the transcript -> refused (FR-007)
}
```

`AuditActorType` (`ACCOUNT | GUEST | SYSTEM`, the feature-001 enum) is **reused** — no new actor enum.

---

## 2. `AiTranscriptionSession` — the MUTABLE control-plane record (FR-001/FR-003/FR-004/FR-006; US1)

```prisma
model AiTranscriptionSession {
  id             String  @id @default(uuid())
  organizationId String  // tenant boundary (FR-005)
  mediaSessionId String  // the 004 room this transcription is over
  meetingId      String  // denormalized for the per-meeting library/timeline
  occurrenceId   String? // the occurrence the transcription happened in (null for a single meeting)

  status AiTranscriptionStatus @default(PENDING) // lifecycle (FR-001/FR-003)

  /// The AI-consent gate verdict captured at start ('ALLOWED'|'BLOCKED'); null until evaluated.
  consentGateOutcome String?

  // Storage reference — the encrypted transcript bytes live in the object store; the DB holds
  // the DISTINCT-namespace key. CLEARED on retention deletion (FR-006).
  storageKey  String? // transcripts/<org>/<id>; null until FINALIZED / after deletion
  contentHash String? // sha256 hex of the PLAINTEXT transcript; null until FINALIZED; SURVIVES deletion

  // Retention & legal hold (the 008/014 retention-sweeper precedent).
  retentionDueAt DateTime? // delete-after time; the sweeper buckets by this (Article X)
  legalHold      Boolean   @default(false) // when true, retention deletion is suppressed (FR-006)
  deletedAt      DateTime? // media-deletion time (retention); null = media present
  deletionReason String?   // 'RETENTION_EXPIRY' (extensible)

  // Lifecycle attribution — who authorized the start (FR-005).
  startedByActorType AuditActorType // ACCOUNT | GUEST | SYSTEM (reuse the 001 enum)
  startedByAccountId String?
  startedByGuestId   String?

  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt
  correlationId String   // the start correlation id (Article XIII); flows to the audit event

  organization Organization           @relation(fields: [organizationId], references: [id])
  meeting      Meeting                @relation(fields: [meetingId], references: [id], onDelete: Cascade)
  mediaSession MediaSession           @relation(fields: [mediaSessionId], references: [id], onDelete: Cascade)
  events       AiTranscriptionEvent[]
  summaries    AiSummary[]

  @@index([organizationId, meetingId, createdAt(sort: Desc)]) // the admin transcription library
  @@index([organizationId, mediaSessionId])                   // per-session lookup at start/stop
  @@index([status, retentionDueAt])                           // the retention sweeper's due-row claim (Article X)
}
```

- **Role.** The single mutable row tracking one AI transcription over one 004 `MediaSession`. **MUTABLE** (status walks `PENDING → ACTIVE → FINALIZED` / `→ FAILED` / `→ DELETED_BY_RETENTION`, and a blocked start writes `BLOCKED_NO_CONSENT` directly) — deliberately **NOT** an append-only model; the immutable evidence lives in `AiTranscriptionEvent`.
- **Key invariants.**
  - **NO-AI-PROCESSING-WITHOUT-CONSENT (FR-001):** a `BLOCKED_NO_CONSENT` row carries `consentGateOutcome='BLOCKED'`, `storageKey=null`, `contentHash=null` — **nothing is produced**.
  - **Encrypt-at-rest (FR-004):** `storageKey` is `transcripts/<org>/<id>`; the bytes at that key are AES-256-GCM ciphertext; `contentHash` is the sha256 of the **plaintext**.
  - **One live transcription per media session:** `start` reuses an existing `PENDING`/`ACTIVE` row for the session rather than minting a second (idempotent open).
  - **Retention (FR-006):** `retentionDueAt` is null until FINALIZED; the sweeper's claim predicate is `status=FINALIZED AND legalHold=false AND retentionDueAt <= now`; on delete `status→DELETED_BY_RETENTION`, `storageKey=null`, `deletedAt`/`deletionReason` set — **`contentHash` survives**.

---

## 3. `AiTranscriptionEvent` — the APPEND-ONLY custody / access ledger (FR-006/FR-008; US1–US5)

```prisma
model AiTranscriptionEvent {
  id                     String @id @default(uuid())
  organizationId         String // tenant boundary (FR-005)
  transcriptionSessionId String // the session this event concerns
  meetingId              String // denormalized for the per-meeting timeline

  eventType AiTranscriptionEventType // the trust-relevant action (FR-006/FR-008)

  // Actor (FR-005) — the resolved identity that acted, or SYSTEM.
  actorType      AuditActorType // ACCOUNT | GUEST | SYSTEM
  actorAccountId String?
  actorGuestId   String?

  // Custody/explainability detail (FR-008) — PII-free, NEVER transcript/summary text.
  consentOutcome String? // set on CONSENT_GATE_DECISION ('ALLOWED'|'BLOCKED', FR-002)
  contentHash    String? // set on FINALIZED / SUMMARY_GENERATED (the integrity proof, FR-004)
  reason         String? // denial/suppression/failure reason code

  createdAt     DateTime @default(now())
  correlationId String   // flows to logs + the AuditRecorder event (same id, Article XIII)

  organization         Organization           @relation(fields: [organizationId], references: [id])
  transcriptionSession AiTranscriptionSession @relation(fields: [transcriptionSessionId], references: [id], onDelete: Cascade)

  @@index([organizationId, meetingId, createdAt])             // the per-meeting timeline
  @@index([transcriptionSessionId, eventType, createdAt])     // a session's custody history (the admin read)
  @@map("ai_transcription_event") // MUST match the append-only trigger's unquoted identifier
}
```

- **Role.** The immutable, DB-hardened **append-only** evidence ledger — every gate decision, start, finalize, fail, block, summary, access, retention delete, and hold suppression is a row here. It is the second leg of the dual-write (the typed `AuditRecorder` event being the 009 hash-chained leg).
- **Append-only (FR-008).** `@@map("ai_transcription_event")` so the **`ai_transcription_event_no_update` / `ai_transcription_event_no_delete`** triggers (see §6) bind to the unquoted snake_case identifier. Any `UPDATE`/`DELETE` raises at the DB — proven by the `APPEND-ONLY` invariant test.
- **Key invariants.** PII-free by construction — the typed `transcription-events.ts` builders + this row carry only ids / `consentOutcome` / `contentHash` / a `reason` code, **never** transcript/summary text. It **survives** the retention sweep (FR-006): the media is deleted, this ledger and the consent records are preserved, and a `RETENTION_DELETED` row is appended.

---

## 4. `AiSummary` — the MUTABLE post-session summary / SOAP-note draft (FR-007; US3)

```prisma
model AiSummary {
  id                     String @id @default(uuid())
  organizationId         String // tenant boundary (FR-005)
  transcriptionSessionId String // the FINALIZED transcript this summary derives from
  meetingId              String // denormalized for the per-meeting library

  summaryType AiSummaryType   // GENERIC | SOAP_NOTE (vertical-aware, FR-007)
  status      AiSummaryStatus @default(PENDING) // lifecycle (FR-007)

  // Storage reference — the encrypted summary bytes live in the object store; CLEARED on
  // retention deletion (FR-006).
  storageKey  String? // summaries/<org>/<id>; null until FINALIZED / after deletion
  contentHash String? // sha256 hex of the PLAINTEXT summary; null until FINALIZED; SURVIVES deletion

  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt
  correlationId String   // the generate correlation id (Article XIII); flows to the audit event

  organization         Organization           @relation(fields: [organizationId], references: [id])
  transcriptionSession AiTranscriptionSession @relation(fields: [transcriptionSessionId], references: [id], onDelete: Cascade)
  meeting              Meeting                @relation(fields: [meetingId], references: [id])

  // One summary per (transcript, type) — generation is idempotent (FR-007).
  @@unique([transcriptionSessionId, summaryType])
  @@index([organizationId, meetingId, createdAt(sort: Desc)]) // the admin summary library
}
```

- **Role.** The mutable record of a post-session AI summary derived from a `FINALIZED` transcript; bytes encrypted-at-rest under `summaries/<org>/<id>`.
- **Key invariants.**
  - **Idempotent per (transcript, type) (FR-007):** the `@@unique([transcriptionSessionId, summaryType])` makes re-generation an upsert — never a duplicate row.
  - **Vertical-aware (FR-007):** `summaryType` defaults to `SOAP_NOTE` for a `THERAPY` meeting (read from `meeting.appliedTemplateConfig.vertical`), `GENERIC` otherwise; an explicit `summaryType` request overrides.
  - **SUMMARY-REQUIRES-CONSENT-TOO (FR-007):** generation **re-checks** AI consent; a withdraw-after-transcript upserts a `BLOCKED_NO_CONSENT` summary marker and refuses (no encrypted summary, no `FINALIZED` row).
  - **Retention (FR-006):** when the parent transcription is retention-deleted, each related summary's media is deleted and its `storageKey` nulled (the row + `contentHash` survive).

---

## 5. Back-relations (additive only)

```prisma
model Organization {
  // … existing fields/relations unchanged …
  aiTranscriptionSessions AiTranscriptionSession[]
  aiTranscriptionEvents   AiTranscriptionEvent[]
  aiSummaries             AiSummary[]
}

model Meeting {
  // … existing fields/relations unchanged …
  aiTranscriptionSessions AiTranscriptionSession[] // feature 033 (additive)
  aiSummaries             AiSummary[]              // feature 033 (additive)
}

model MediaSession {
  // … existing fields/relations unchanged …
  aiTranscriptionSessions AiTranscriptionSession[] // feature 033 (additive)
}
```

No other existing model is touched. The AI-consent gate **reads** existing 012/004 models (`Meeting.appliedTemplateConfig`, `MediaSession`, `ParticipantMediaState`, `ConsentRecord`/`ConsentPolicy` via the 012 `ConsentEvaluator`) with no schema change.

---

## 6. Migration & non-declarative constraints

- One additive migration `packages/database/prisma/migrations/20260620153341_033_ai_transcription/migration.sql` adding the four enums, the three models + back-relations.
- The **append-only triggers** are non-declarative (Article XVI) and live in `packages/database/prisma/migrations-extra/append_only.sql` (and are hand-added to the migration's tail):
  ```sql
  CREATE TRIGGER ai_transcription_event_no_update BEFORE UPDATE ON ai_transcription_event
    FOR EACH ROW EXECUTE FUNCTION audit_append_only();
  CREATE TRIGGER ai_transcription_event_no_delete BEFORE DELETE ON ai_transcription_event
    FOR EACH ROW EXECUTE FUNCTION audit_append_only();
  ```
  `ai_transcription_session`, `ai_summary` are deliberately **NOT** triggered — they are MUTABLE (status transitions, retention nulling). `ai_transcription_event` joins the `consent_record` / `sso_login_event` (and later `clinical_note_version`) family of append-only ledgers sharing the `audit_append_only()` raise.
- After the schema change: `pnpm --filter @repo/database migrate:dev -- --name 033_ai_transcription`, regenerate the client (`postinstall`), then regenerate + commit the API contract (`pnpm --filter @repo/api-client generate`).
