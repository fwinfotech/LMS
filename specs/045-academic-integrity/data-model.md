# Data Model: Academic Integrity

**Feature ID:** `045-academic-integrity`

New module `modules/integrity`. Four persisted aggregates/entities — `IntegrityPolicy` (1:1 with a 017
assessment), `AttemptMonitoringRecord` (1:1 with an attempt/submission), `IntegrityReport` (1:1 with a
018 submission) with its child `OriginalityResult` rows and `AnomalyFlag` rows. All tenant-scoped
(Art. IV). Soft-delete default per Art. IX where a record can be retracted; the report/results are
upserted-in-place (no soft-delete) because there is exactly one current report per submission (FR-011).

## Entities

### IntegrityPolicy
The per-assessment configuration of trust controls. Belongs to exactly one 017 assessment, one org.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope (Art. IV) |
| `assessmentId` | UUID | the 017 assessment this governs (1:1) |
| `monitoringRequired` | boolean | attempt monitoring required (FR-001) |
| `originalityEnabled` | boolean | originality checking runs (FR-001) |
| `corpus` | enum `external_only \| external_plus_peer` | comparison corpus; default `external_only` (FR-015) |
| `flagSimilarityPct` | int 0–100 | similarity at/above which an answer flags (FR-001) |
| `holdFlagged` | boolean | a flagged report holds the submission from auto-grade pending review (FR-001/009) |
| `providerUnavailableStance` | enum `fail_closed \| proceed_ungated` | default `fail_closed` (FR-014) |
| `createdAt` / `updatedAt` | timestamp (UTC) | |
| `deletedAt` | timestamp (UTC) \| null | soft-delete (Art. IX) |

### AttemptMonitoringRecord
The trace of how one attempt was taken — the monitoring signals captured during the take. One per
attempt/submission, one org.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | org scope (Art. IV) |
| `assessmentId` | UUID | the monitored assessment |
| `submissionId` | UUID \| null | the 018 submission once handed in (null while in-flight) |
| `learnerId` | UUID | the assessed learner |
| `providerSessionRef` | string \| null | opaque provider session id (no PII) |
| `consentRecorded` | boolean | the `proctoring_capture` consent that permitted capture (FR-007) |
| `rawSignals` | JSON | provider-supplied signal entries; grader-only evidence (FR-008) |
| `status` | enum `started \| completed \| incomplete` | `incomplete` when the provider could not complete (FR-014) |
| `startedAt` / `completedAt` | timestamp (UTC) | |

### IntegrityReport (aggregate root)
The single combined view attached to one submission — its per-answer originality results plus its
attempt's anomaly flags, summarized into an overall risk level. Exactly one per submission (FR-004/011).

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | org scope (Art. IV) |
| `submissionId` | UUID | the 018 submission (1:1) |
| `assessmentId` | UUID | denormalized for the grader list |
| `riskLevel` | enum `clear \| low \| medium \| high` | derived on every save from results + flags (FR-004) |
| `holdState` | enum `none \| held \| acknowledged` | `held` gates auto-grade; `acknowledged` after grader review (FR-009) |
| `originalityState` | enum `pending \| partial \| complete \| incomplete` | rollup of `OriginalityResult` states (FR-006/014) |
| `acknowledgedBy` | UUID \| null | grader who acknowledged (FR-012) |
| `acknowledgedAt` | timestamp (UTC) \| null | |
| `createdAt` / `updatedAt` | timestamp (UTC) | |

### OriginalityResult (child of IntegrityReport)
The outcome of checking one answer (typed or file) for similarity. One per checked answer per submission.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | org scope (Art. IV) |
| `submissionId` | UUID | the submission whose report owns it |
| `answerRef` | string | stable ref to the checked answer: `text:<questionId>` or `file:<assetId>` |
| `similarityPct` | int 0–100 \| null | null while pending/incomplete |
| `matchedSources` | JSON | matched-source summary; grader-only detail (FR-008) |
| `state` | enum `pending \| complete \| incomplete` | `incomplete` marked, never dropped (FR-006) |
| `checkedAt` | timestamp (UTC) \| null | |

### AnomalyFlag (child of IntegrityReport)
A single human-readable irregularity derived from monitoring signals, attached to the attempt's report.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | org scope (Art. IV) |
| `submissionId` | UUID | the submission whose report owns it |
| `kind` | enum `AnomalyKind` | `left_assessment \| no_face \| multiple_faces \| identity_unconfirmed \| abnormal_pattern` (FR-005) |
| `detail` | string \| null | short human-readable note |
| `observedAt` | timestamp (UTC) | |

## Value objects

- **SimilarityScore** — pure helper `clampPct(n) = min(100, max(0, round(n)))`; always within `[0,100]`.
- **RiskLevel** — derived by the pure reducer `deriveRisk(results, flags, policy)`: `high` if any
  `OriginalityResult.similarityPct >= policy.flagSimilarityPct` **or** any blocking `AnomalyFlag` kind;
  `incomplete` results under `fail_closed` raise risk to at least `medium`; `clear` only when all results
  are `complete` and below threshold and there are no flags. Pure, no I/O.
- **AnomalyKind** — closed enum (above); `deriveAnomalies(rawSignals): AnomalyFlag[]` reduces vendor
  signals to this set (FR-005, D8).
- **CorpusMode** — `external_only | external_plus_peer`; `external_plus_peer` always tenant-scoped (FR-015).
- **ProviderStance** — `fail_closed | proceed_ungated` (FR-014).

## Read models

- **IntegrityReportView** (grader-only, course-owner/admin authz) — full report: `riskLevel`, `holdState`,
  `originalityState`, per-answer `{ answerRef, similarityPct, matchedSources, state }`, and
  `anomalyFlags: { kind, detail, observedAt }[]`. Visible only to those authorized to grade the
  submission's course (FR-008).
- **LearnerIntegritySummaryView** (own-submission authz) — `{ monitored: boolean, originalityChecked:
  boolean, outcome: 'clear' | 'under_review' | 'flagged' }`. Carries **no** matched sources, per-source
  breakdown, raw signals, or other learners' data (FR-008/SC-005, D9).

## Invariants

1. **Exactly one current report per submission** (FR-004/011) — `@@unique(tenantId, submissionId)` on
   `IntegrityReport`; re-derivation upserts in place. One `OriginalityResult` per
   `(tenantId, submissionId, answerRef)` via `@@unique`; re-checks overwrite (SC-008: 5 re-runs → 1 report).
2. **No silent drop** (FR-006/014) — a check that cannot complete is persisted as `incomplete`, never
   absent; the report's `originalityState` reflects `incomplete`.
3. **Fail-closed gates auto-grade** (FR-014/Art. II) — when stance is `fail_closed` and any check is
   `incomplete`, or the report is `held`, `IntegrityGateAdapter.assertGradable` refuses (no auto-grade
   past a missing/flagged check). **Covered by `test:invariants:gate`.**
4. **Consent-gated capture** (FR-007/Art. VI) — a monitored attempt that captures personal data cannot
   start unless `proctoring_capture` consent is granted; an org mandate never substitutes. **Covered by
   `test:invariants:gate`** (the "protected personal-data flows denied when consent absent" invariant).
5. **Learner never sees grader-only detail** (FR-008/SC-005) — the learner-facing projection structurally
   omits matched sources, per-source breakdown, raw signals, and any other learner's data.
6. **Tenant isolation** (Art. IV/FR-010/SC-004) — every policy, monitoring record, result, flag, and
   report carries `tenantId`; every read/write filters by it; peer corpus queries are tenant-scoped, never
   cross-org.
7. **Hold cleared only by an authorized acknowledge/override** (FR-009/012) — `holdState` moves
   `held → acknowledged` only via `acknowledgeReport`/`overrideHold` by a course owner/admin, each
   audited.

## Domain events (via the transactional outbox)

- **IntegrityReportRaised** — emitted when a report first reaches `held` (payload: `submissionId`,
  `assessmentId`, `riskLevel`); single owner downstream is 021 notifications (notify the grader). No
  direct cross-feature call (Art. XIV).
- **IntegrityHoldCleared** — emitted on acknowledge/override (payload: `submissionId`, `acknowledgedBy`).
- *(Consumes 018's existing `SubmissionReceived` — this module is its single subscriber for originality
  enqueue, D1. It does not re-emit it.)*

## Prisma models

```prisma
model IntegrityPolicy {
  id                        String    @id @default(uuid(7)) @db.Uuid
  tenantId                  String    @map("tenant_id") @db.Uuid
  assessmentId              String    @map("assessment_id") @db.Uuid
  monitoringRequired        Boolean   @default(false) @map("monitoring_required")
  originalityEnabled        Boolean   @default(false) @map("originality_enabled")
  corpus                    String    @default("external_only") // external_only | external_plus_peer
  flagSimilarityPct         Int       @default(80) @map("flag_similarity_pct")
  holdFlagged               Boolean   @default(true) @map("hold_flagged")
  providerUnavailableStance String    @default("fail_closed") @map("provider_unavailable_stance")
  createdAt                 DateTime  @default(now()) @map("created_at")
  updatedAt                 DateTime  @updatedAt @map("updated_at")
  deletedAt                 DateTime? @map("deleted_at")

  @@unique([tenantId, assessmentId])
  @@map("integrity_policy")
}

model AttemptMonitoringRecord {
  id                String    @id @default(uuid(7)) @db.Uuid
  tenantId          String    @map("tenant_id") @db.Uuid
  assessmentId      String    @map("assessment_id") @db.Uuid
  submissionId      String?   @map("submission_id") @db.Uuid
  learnerId         String    @map("learner_id") @db.Uuid
  providerSessionRef String?  @map("provider_session_ref")
  consentRecorded   Boolean   @default(false) @map("consent_recorded")
  rawSignals        Json      @default("[]") @map("raw_signals")
  status            String    @default("started") // started | completed | incomplete
  startedAt         DateTime  @default(now()) @map("started_at")
  completedAt       DateTime? @map("completed_at")

  @@unique([tenantId, submissionId])
  @@index([tenantId, assessmentId, learnerId])
  @@map("attempt_monitoring_record")
}

model IntegrityReport {
  id              String    @id @default(uuid(7)) @db.Uuid
  tenantId        String    @map("tenant_id") @db.Uuid
  submissionId    String    @map("submission_id") @db.Uuid
  assessmentId    String    @map("assessment_id") @db.Uuid
  riskLevel       String    @default("clear") @map("risk_level") // clear | low | medium | high
  holdState       String    @default("none") @map("hold_state")  // none | held | acknowledged
  originalityState String   @default("pending") @map("originality_state")
  acknowledgedBy  String?   @map("acknowledged_by") @db.Uuid
  acknowledgedAt  DateTime? @map("acknowledged_at")
  createdAt       DateTime  @default(now()) @map("created_at")
  updatedAt       DateTime  @updatedAt @map("updated_at")

  results         OriginalityResult[]
  flags           AnomalyFlag[]

  @@unique([tenantId, submissionId])
  @@index([tenantId, assessmentId])
  @@map("integrity_report")
}

model OriginalityResult {
  id            String    @id @default(uuid(7)) @db.Uuid
  tenantId      String    @map("tenant_id") @db.Uuid
  reportId      String    @map("report_id") @db.Uuid
  submissionId  String    @map("submission_id") @db.Uuid
  answerRef     String    @map("answer_ref")
  similarityPct Int?      @map("similarity_pct")
  matchedSources Json     @default("[]") @map("matched_sources")
  state         String    @default("pending") // pending | complete | incomplete
  checkedAt     DateTime? @map("checked_at")

  report        IntegrityReport @relation(fields: [reportId], references: [id])

  @@unique([tenantId, submissionId, answerRef])
  @@index([tenantId, reportId])
  @@map("originality_result")
}

model AnomalyFlag {
  id           String   @id @default(uuid(7)) @db.Uuid
  tenantId     String   @map("tenant_id") @db.Uuid
  reportId     String   @map("report_id") @db.Uuid
  submissionId String   @map("submission_id") @db.Uuid
  kind         String   // left_assessment | no_face | multiple_faces | identity_unconfirmed | abnormal_pattern
  detail       String?
  observedAt   DateTime @default(now()) @map("observed_at")

  report       IntegrityReport @relation(fields: [reportId], references: [id])

  @@index([tenantId, reportId])
  @@map("anomaly_flag")
}
```

## Indexes

- `IntegrityPolicy @@unique(tenantId, assessmentId)` — 1:1 policy per assessment; powers the policy read
  on submit and on take.
- `AttemptMonitoringRecord @@unique(tenantId, submissionId)` — 1:1 with the handed-in attempt;
  `@@index(tenantId, assessmentId, learnerId)` powers the in-flight session lookup at attempt start.
- `IntegrityReport @@unique(tenantId, submissionId)` — the single-report invariant + idempotent upsert;
  `@@index(tenantId, assessmentId)` powers the grader's per-assessment report list.
- `OriginalityResult @@unique(tenantId, submissionId, answerRef)` — idempotent per-answer re-check;
  `@@index(tenantId, reportId)` loads a report's results.
- `AnomalyFlag @@index(tenantId, reportId)` — loads a report's flags.

## Migration notes

- One Prisma migration adds the four tables above. No changes to 017's `assessment` or 018's `submission`
  tables (policy is a 1:1 side table, D10).
- Two gated consent purposes — `proctoring_capture` and `originality_external` — added to the consent
  catalogue's gated set (extends `DEFAULT_PURPOSES`); seeded per tenant via the existing
  `ensureSeeded` path (D6). No new audit table — sensitive actions use the platform `AuditRecordPort`
  (append-only via `prisma/migrations-extra/append_only.sql`, FR-012/Art. IX). Outbox table reused.
