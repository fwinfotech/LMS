# Tasks: Attendance & Participation Tracking (feature 013)

**Input**: Design documents from `specs/013-attendance/`
**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (user stories US1–US8, SC-001…SC-016), [data-model.md](./data-model.md), [contracts/](./contracts/README.md), [research.md](./research.md), [quickstart.md](./quickstart.md)

**Tests**: REQUIRED. The spec mandates tests for every acceptance criterion (Article XV; `## User Scenarios & Testing` is `*(mandatory)*`; each User Story carries an **Independent Test**; SC-001…SC-016 are measurable). Every SC is mapped to at least one explicit `[test]`-bearing task below.

**Organization**: Tasks are grouped by user story (priority order). Foundational work (schema, shared `audit.ts`/`rbac.ts`, the two cross-feature seams, the module shell) blocks all stories. Backend tasks precede the api-client regeneration, which precedes frontend tasks (Articles XI/XIX).

## Format

`- [ ] [TaskID] [P?] [Story] Description with exact file path`

- **[P]** = parallelizable (different files, no dependency on an incomplete task in the same wave).
- **[Story]** label (US1…US8) on user-story-phase tasks only; Setup/Foundational/Polish carry none.

## Conventions for this monorepo (grounded in the existing codebase)

- API module: `apps/api/src/attendance/` (sibling to `consent/`, `templates/`, `recording/`). Thin controllers; services own logic + audit; ports with safe-default adapters for every seam; `@OrgScoped` + `TenantPrismaService` + `@RequirePermission` for admin routes; token-in-handler for session/self/public routes.
- API tests are **flat** in `apps/api/test/*.spec.ts` (NOT colocated), named `usN-<topic>.spec.ts` for story tests and `<topic>-<aspect>.spec.ts` for cross-cutting suites; shared fixtures in `apps/api/test/attendance-helpers.ts` (the `consent-helpers.ts` / `media-helpers.ts` precedent). Set `DATABASE_URL` before DB-hitting runs.
- Prisma schema: `packages/database/prisma/schema.prisma`; non-declarative guards: `packages/database/prisma/migrations-extra/append_only.sql`. Migration name `013_attendance`.
- Shared: `packages/shared/src/audit.ts` (action catalog + `AuditEventInput.action` union), `packages/shared/src/rbac.ts` (PERMISSIONS + ROLE_PERMISSIONS + MUTATING/PRIVILEGED sets).
- Admin UI: `apps/admin/src/pages/attendance/`, hooks `apps/admin/src/hooks/use-attendance.ts`, locales `apps/admin/src/locales/{en,hi}.ts`, MSW `apps/admin/src/test/msw.ts`; component tests colocated `*.test.tsx`.
- Web UI: `apps/web/src/pages/attendance/`, hooks `apps/web/src/hooks/use-attendance.ts`, locales `apps/web/src/locales/{en,hi}.ts`, MSW `apps/web/src/test/msw.ts`.
- Frontends consume `@repo/api-client` ONLY (generated + committed `packages/api-client/src/schema.ts`).

---

## Phase 1: Setup (shared infrastructure & catalog additions)

**Purpose**: Add the shared action/permission catalog entries and stub the module so every later phase compiles against stable symbols. No business logic yet.

- [X] T001 Add `ATTENDANCE_ACTIONS` to `packages/shared/src/audit.ts`: a `readonly` tuple `['attendance.finalized','attendance.overridden','attendance.certificate_issued','attendance.certificate_revoked','attendance.exported','attendance.action_denied']` with a doc-block mirroring `CONSENT_ACTIONS` (facts-only payloads, PII-free), export `type AttendanceAction`, and add `AttendanceAction` to the `AuditEventInput['action']` union. (FR-029/FR-031; US7)
- [X] T002 Widen the recorder allowlist in `apps/api/src/audit/audit-recorder.service.ts`: import `ATTENDANCE_ACTIONS` and spread `...ATTENDANCE_ACTIONS` into `KNOWN_ACTIONS` (the additive one-liner every feature 010/011/012 added — without it every `attendance.*` emission throws "Unknown audit action"). (FR-029; US7)
- [X] T003 [P] Add the two permissions to `packages/shared/src/rbac.ts`: append `'attendance:read'` and `'attendance:manage'` to `PERMISSIONS`; grant `attendance:read`+`attendance:manage` to `OWNER` and `ADMIN`, `attendance:read`+`attendance:manage` to `HOST` (own-scope enforced at the service layer, like `session:read`), and `attendance:read` ONLY to `AUDITOR`; add `attendance:manage` to `MUTATING_PERMISSIONS` and to `PRIVILEGED_PERMISSIONS` (Owner/Admin MFA-gated, the `consent:manage` precedent). Do NOT add `attendance:read` to either set (Auditor read-only invariant). (FR-016/FR-033; Article VI)
- [X] T004 [P] Create the typed audit-event constructors `apps/api/src/audit/attendance-events.ts` (mirror `template-events.ts`): an `AttendanceActor` union (`ACCOUNT`/`GUEST`/`SYSTEM`), and `AttendanceEvents` with `finalized` (target `MediaSession`, `newValue`=counts), `overridden` (target `MediaSession`, `oldValue={verdict}`, `newValue={verdict,recordId}`, optional reason as a fact), `certificateIssued` (target `MediaSession`, `newValue={certificateId,subjectKey,criteriaMet}` — NO raw token), `certificateRevoked` (target `MediaSession`, `newValue={certificateId,reason?}`), `exported` (target `MediaSession` for SESSION scope or org/meeting for DATE_RANGE, `newValue={scope,format,rowCount,range?}`), and `actionDenied` (`newValue={attemptedAction,reason}`). Facts/ids/labels only — never a token/secret/content (FR-031). (US3/US4/US5/US6/US7)
- [X] T005 Create the module shell `apps/api/src/attendance/attendance.module.ts` importing `AuthModule`, `RbacModule`, `AuditModule` (the `consent.module.ts` shape) with empty providers/controllers for now; register `AttendanceModule` in `apps/api/src/app.module.ts` `imports`. (plan "Structure Decision")

**Checkpoint**: shared catalog + permissions compile; `pnpm --filter @repo/shared typecheck` green; the empty module wires into the app.

---

## Phase 2: Foundational (schema, the two cross-feature seams, DTOs) — BLOCKS all user stories

**Purpose**: The append-only segment ledger, the four models, the `PRESENCE_SEGMENT_PORT` (004) and `ATTENDANCE_VERDICT_PORT` (011) seams, and the DTOs. Until the ledger captures presence and the models exist, no story can derive, evaluate, report, or certify.

### Schema & migration

- [X] T006 Add the four models + two enums to `packages/database/prisma/schema.prisma` exactly per [data-model.md](./data-model.md): enums `AttendanceVerdict` (PRESENT/PARTIAL/ABSENT) + `CertificateStatus` (ISSUED/REVOKED); models `AttendanceSegment` (append-only, `source` MAIN, `startedAt`/`endedAt`/`closeReason`, indexes), `AttendanceRecord` (credited/boundary/flags/derived+override verdict/score, `@@unique([mediaSessionId, resolvedIdentityKey])`, `certificate Certificate?`), `Certificate` (`@@unique([organizationId, mediaSessionId, subjectKey])`, `verifyTokenHash @unique`, `attendanceRecordId @unique` FK onDelete Cascade, `criteriaMet Json`, status/revocation cols, `issuedByActorType AuditActorType`), `AttendanceExport` (scope/range/format/rowCount/exportedBy). Add the four `Organization` back-relations (`attendanceSegments`/`attendanceRecords`/`certificates`/`attendanceExports`). No `MediaSession`/`Meeting` model edit (referenced by id). (data-model.md; FR-001..FR-008/FR-022..FR-026)
- [X] T007 Generate the migration: `pnpm --filter @repo/database migrate:dev -- --name 013_attendance` (sets `DATABASE_URL` to the dev DB). Confirm `packages/database/prisma/migrations/*_013_attendance/migration.sql` is created and applied; regenerate the client (`pnpm --filter @repo/database generate`). (Article XVI — one additive migration, no edits to prior migrations)
- [X] T008 Append the append-only guards to `packages/database/prisma/migrations-extra/append_only.sql` (the `to_regclass`-guarded `CREATE OR REPLACE FUNCTION` + `DROP TRIGGER IF EXISTS` + `CREATE TRIGGER ... BEFORE UPDATE OR DELETE` pattern already used for `audit_log`/`consent_record`/`FileVersion`): (a) `AttendanceSegment` — reject UPDATE when `OLD.endedAt IS NOT NULL` (closed rows immutable) and reject all DELETE; permit the single open→closed transition. (b) `Certificate` — reject UPDATE that changes `mediaSessionId`/`subjectKey`/`verifyTokenHash`/`issuedAt`/`criteriaMet`, reject DELETE; permit only the revocation column transition. Document the apply step. (data-model.md "Append-only enforcement"; FR-026)

### Cross-feature seam: 004 presence-segment capture (NEW reserved seam, filled here)

- [X] T009 Create the seam port `apps/api/src/media/presence-segment.port.ts` (mirror `media/recording-resolve.port.ts`): interface `PresenceSegmentPort` with `openSegment({ mediaSessionId, meetingId, organizationId, resolvedIdentityKey, accountId?, guestIdentityId?, participantId?, startedAt })` and `closeSegment({ mediaSessionId, resolvedIdentityKey, endedAt, closeReason })`; the `PRESENCE_SEGMENT_PORT` symbol; and `NoopPresenceSegmentAdapter` (safe default — does nothing when no attendance feature is present). Register the no-op default in `apps/api/src/media/media.module.ts` providers (`{ provide: PRESENCE_SEGMENT_PORT, useClass: NoopPresenceSegmentAdapter }`). (plan "Deferred dependencies"; the `RECORDING_RESOLVE_PORT` precedent)
- [X] T010 Invoke the seam at the three presence transitions in `apps/api/src/media/media.service.ts`, injecting `PRESENCE_SEGMENT_PORT`: (a) in `confirmConnected` on the first `CONNECTED` (`target==='CONNECTED' && !wasConnected`) → `openSegment`; (b) in `leave` on the guarded transition to DISCONNECTED → `closeSegment({ closeReason:'LEAVE', endedAt: now })`; and the reconnect re-open path. Behavior is otherwise unchanged (no new media response field). (plan R1; FR-002/FR-003)
- [X] T011 Invoke `closeSegment({ closeReason:'DROPPED' })` from the drop path in `apps/api/src/media/session-reconcile.sweeper.ts` where a participant is reconciled to DISCONNECTED/dropped (the sweeper that overwrites `droppedAt`). Keep the sweeper disabled under `NODE_ENV=test` (direct-invocable in specs, Article X). (plan R1; FR-003)

### Cross-feature seam: 011 ATTENDANCE/CERTIFICATE verdict (replace the safe default — this feature OWNS it)

- [X] T012 Create the verdict port `apps/api/src/templates/attendance-verdict.port.ts` (mirror `templates/consent-gate.port.ts`): interface `AttendanceVerdictPort` with `evaluateForRequiredStep({ meetingId, stepType }): Promise<{ outcome: 'ALLOWED' | 'BLOCKED'; source: string }>`; the `ATTENDANCE_VERDICT_PORT` symbol; and a `RecordedAttendanceVerdictAdapter` safe-default returning `{ outcome:'ALLOWED', source:'RECORDED' }` (the exact value `evaluateVerdict` returns today, so behavior is unchanged until 013 binds). (plan R7/FR-027/FR-028; US8)
- [X] T013 Repoint `apps/api/src/templates/required-steps.service.ts#evaluateVerdict` to delegate `ATTENDANCE` and `CERTIFICATE` to the injected `ATTENDANCE_VERDICT_PORT` (the same shape the `CONSENT` branch already uses for `consentGate`); leave `IDENTITY_CHECK`/`INTAKE` on the inline `'RECORDED'` default. Inject `@Inject(ATTENDANCE_VERDICT_PORT)`. Register the safe-default binding `{ provide: ATTENDANCE_VERDICT_PORT, useClass: RecordedAttendanceVerdictAdapter }` in `apps/api/src/templates/templates.module.ts` providers (repointed to the real adapter in T053). **`RequiredStepsService` row/gate/satisfy logic and `MeetingRequiredStep` are otherwise UNCHANGED** (Article XI). (FR-028; US8)
- [X] T014 [P] [test] `apps/api/test/templates-verdict-port-default.spec.ts`: with the safe-default `RecordedAttendanceVerdictAdapter` bound, `satisfy('ATTENDANCE')` and `satisfy('CERTIFICATE')` still flip PENDING→SATISFIED with `satisfactionSource:'RECORDED'` (proves T013 did NOT regress 011's existing behavior before the real engine binds). (Article XI regression guard)

### DTOs (class-validator, behind the global ValidationPipe)

- [X] T015 [P] Create `apps/api/src/attendance/dto/attendance-report.dto.ts`: `AttendanceReportQueryDto` (all optional: `meetingId`/`mediaSessionId`/`participantKey`/`from`/`to`/`verdict`/`cursor`/`limit`), `AttendanceRecordItemDto` (the full report item incl. `subject`, `creditedMinutes`, `breakoutMinutes`, boundaries, flags, `effectiveLengthMinutes`/Basis, `derivedVerdict`, `effectiveVerdict`, `overridden`, `override`, `participationScore`, `scoreInputs`, `certificate`), `AttendanceReportDto` (`items`+`nextCursor`). Explicit `@ApiProperty({ type: ... })` (no decorator metadata under swc). (contracts/attendance-report.md)
- [X] T016 [P] Create `apps/api/src/attendance/dto/attendance-finalize.dto.ts` (`FinalizeAttendanceDto` { correlationId?, issueCertificates? }, `AttendanceFinalizeResultDto` counts), `attendance-override.dto.ts` (`OverrideAttendanceDto` { verdict, reason?, correlationId? }), `certificate.dto.ts` (`IssueCertificatesDto`, `CertificateIssuanceResultDto`, `CertificateDto`, `RevokeCertificateDto`, `CertificateVerificationDto` with the three validity shapes), and `attendance-export.dto.ts` (`AttendanceExportQueryDto` = report query + required `format`). (contracts/*)

**Checkpoint**: schema migrates; the segment ledger fills on media presence transitions (no-op when attendance unbound, real once bound in US1); the 011 verdict seam delegates to a safe default; DTOs typecheck. User stories can begin.

---

## Phase 3: User Story 1 — Accurate per-participant attendance, summed across reconnects & breakouts (Priority: P1) 🎯 MVP

**Goal**: From the existing presence/admission/breakout records, derive ONE attendance record per identity whose credited duration is the SUM of present segments (main-room + breakout), excluding the offline gap — never wall-clock — and which reconciles (re-derivation is idempotent).

**Independent Test**: drive join→drop→reconnect→breakout→leave against the real records; assert one record, `creditedDurationSec` = segment-sum (gap excluded), breakout counted, re-derive identical, never-joined → ABSENT.

### Implementation

- [X] T017 [P] [US1] Create `apps/api/src/attendance/attendance-segment-recorder.service.ts` — owns `AttendanceSegment` writes via the raw global `PrismaClient` (PRISMA): `openSegment` inserts a new open row; `closeSegment` sets `endedAt`/`closeReason` on the single OPEN row for `(mediaSessionId, resolvedIdentityKey)` (guarded `updateMany where endedAt: null`). Reconnect ⇒ a NEW row (never reopen). Strictly append-only. (data-model.md `AttendanceSegment`; FR-002/FR-003)
- [X] T018 [P] [US1] Create `apps/api/src/attendance/presence-segment.adapter.ts` implementing `media/presence-segment.port.ts` → delegates to `AttendanceSegmentRecorder`. (the `recording-resolve.adapter.ts` precedent)
- [X] T019 [US1] Bind the real adapter into MediaModule by `forwardRef`: in `apps/api/src/attendance/attendance.module.ts` export `PresenceSegmentAdapter` + the `PRESENCE_SEGMENT_PORT` binding; in `apps/api/src/media/media.module.ts` import `forwardRef(() => AttendanceModule)` and repoint `{ provide: PRESENCE_SEGMENT_PORT, useExisting: PresenceSegmentAdapter }` (keep `NoopPresenceSegmentAdapter` as the documented fallback). MediaModule keeps no hard dependency on attendance logic (the adapter reads only PRISMA). (plan "Deferred dependencies"; Article XI)
- [X] T020 [US1] Create `apps/api/src/attendance/attendance-derivation.service.ts` — the segment-sum engine (data-model.md "Derivation algorithm"): for a `MediaSession`, for each distinct `resolvedIdentityKey` across `AttendanceSegment` (main-room), `BreakoutEvent` (007 breakout intervals), and `LobbyArrival` (003 admitted-but-never-connected → no-show): build main-room intervals (open segments bounded by `MediaSession.endedAt` or now), build breakout intervals from `BreakoutEvent` — per-identity OPEN on `ASSIGNED`/`MOVED`-in/`OBSERVER_JOINED` (keyed by `targetResolvedIdentityKey`), CLOSE on `MOVED`-out/`OBSERVER_LEFT` **or** the session-level `RETURNED_ALL` (no target key → applied to every identity then in a breakout); `AUTO_ASSIGNED` is a session-level summary and is NOT consumed (its placements arrive as per-participant `ASSIGNED`/`MOVED`, per data-model.md "Derivation algorithm" step 2) — **union-normalize** (sort+merge overlapping/contiguous), `creditedDurationSec=Σ(merged)`, `firstJoinAt`/`lastLeaveAt`=min/max, `breakoutDurationSec`=breakout portion, `segmentCount`. Pure interval math in a separate `apps/api/src/attendance/presence-intervals.ts` helper for unit-testability. (FR-001..FR-006)
- [X] T021 [US1] Create `apps/api/src/attendance/attendance.mappers.ts` (`AttendanceRecord` row → `AttendanceRecordItemDto`, computing `effectiveVerdict = overrideVerdict ?? derivedVerdict` and `overridden`, minutes from seconds) and use it in an `attendance.service.ts` `deriveSession(mediaSessionId)` that upserts the `AttendanceRecord` per `(mediaSessionId, resolvedIdentityKey)` **preserving any existing override** (never clear `overrideVerdict`). Re-running yields the identical row set. (FR-001 idempotent re-derivation; R4)

### Tests for User Story 1 (Article XV)

- [X] T022 [P] [US1] [test] `apps/api/test/attendance-helpers.ts` — shared fixtures: seed org+meeting+`MediaSession`, mint participant/guest media tokens, drive presence transitions, open/close `AttendanceSegment`s directly, emit `BreakoutEvent`s, create `LobbyArrival`s (the `media-helpers.ts`/`consent-helpers.ts` precedent). (test infra for US1–US8)
- [X] T023 [P] [US1] [test] `apps/api/test/presence-intervals.spec.ts` — unit-test the pure union/normalization (`presence-intervals.ts`): overlapping segments → true union (no double-count), contiguous segments → merged (no under-count), disjoint → summed. **SC-003**.
- [X] T024 [P] [US1] [test] `apps/api/test/us1-attendance-segment-sum.spec.ts` — join→drop→reconnect→breakout→leave yields ONE record; `creditedDurationSec` = seg1+seg2+breakout with the offline gap EXCLUDED; an explicit assertion that the value is **less than** `lastLeaveAt−firstJoinAt` wall-clock (wall-clock would over-count). Include a breakout interval **closed by a session-level `RETURNED_ALL`** (the fan-out event has no `targetResolvedIdentityKey`, yet the interval still closes for this identity) AND assert a session-level `AUTO_ASSIGNED` summary event is NOT double-counted on top of the per-participant `ASSIGNED`/`MOVED` it summarizes (data-model.md "Derivation algorithm" step 2). **SC-002**.
- [X] T025 [P] [US1] [test] `apps/api/test/us1-attendance-reconcile-idempotent.spec.ts` — derive a session twice; the record set is identical (counts, durations, boundaries) — reconciliation/idempotency of derivation. **SC-001**.
- [X] T026 [P] [US1] [test] `apps/api/test/us1-attendance-noshow.spec.ts` — an identity present only in `LobbyArrival` (admitted, no segment) and an identity never arriving both yield a zero-duration ABSENT record, distinct from a present-but-short attendee; a guest identity is attributed via `guestIdentityId`/`guest:<id>` and is tenant-scoped. **SC-005** (+ US1-AS6 guest).
- [X] T027 [P] [US1] [test] `apps/api/test/us1-presence-segment-port.spec.ts` — driving the 004 media flow (confirmConnected/leave + sweeper drop) writes the expected `AttendanceSegment` rows through `PRESENCE_SEGMENT_PORT`; the closed rows are append-only (a direct UPDATE/DELETE of a closed row is rejected by the trigger). (FR-002/FR-003 capture; data-model.md append-only)

**Checkpoint**: US1 is independently testable — the segment-sum record is the trustworthy foundation for US2/US4/US5.

---

## Phase 4: User Story 2 — Server-evaluated completion rules mark "present" only when the minimum is met (Priority: P1)

**Goal**: Read the completion rule from the 011 template snapshot (safe default when unset), evaluate it server-side against the segment-sum credited duration, and set `derivedVerdict` PRESENT only at-or-above the inclusive threshold; compute the effective-session-length basis for percentage rules.

**Independent Test**: configure min-minutes / min-percent / combined; evaluate durations above/at/below; assert PRESENT only at/above (inclusive), reproducible, reads the segment-sum; no-rule → safe default.

### Implementation

- [X] T028 [P] [US2] Create `apps/api/src/attendance/completion-rule.reader.ts` — read the completion rule (`{ minMinutes?, minPercent? }`) from the meeting's 011 template snapshot via the raw PRISMA, parsed with **Zod** (external/snapshot payload, Article XVII); resolve precedence TEMPLATE → ORG_DEFAULT → `SAFE_DEFAULT_ANY_PRESENCE`, returning the rule + its `appliedRuleSource`. (FR-009/FR-012; plan R3)
- [X] T029 [P] [US2] Create `apps/api/src/attendance/completion-rule.evaluator.ts` — a pure function `(creditedDurationSec, effectiveLengthSec, rule) → AttendanceVerdict`: PRESENT when credited ≥ minMinutes·60 AND credited ≥ minPercent% · effectiveLength (combination semantics: all configured minima must be met — documented), inclusive boundary; PARTIAL when >0 but below; ABSENT when 0. Safe-default rule = "present if any presence". (FR-010/FR-013; SC-004)
- [X] T030 [P] [US2] Create `apps/api/src/attendance/effective-length.ts` — compute `effectiveLengthSec`/`effectiveLengthBasis` (ACTUAL session span when available, else SCHEDULED duration) and `lateJoin`/`earlyLeave` from configurable grace/margin env (the documented R2 basis). (FR-007/FR-013)
- [X] T031 [US2] Wire the reader+evaluator+effective-length into `attendance-derivation.service.ts` (T020): set `derivedVerdict`, `appliedRuleSource`/`appliedMinMinutes`/`appliedMinPercent`, `effectiveLengthSec`/Basis, `lateJoin`/`earlyLeave` on the upserted record. (FR-010/FR-012)

### Tests for User Story 2

- [X] T032 [P] [US2] [test] `apps/api/test/completion-rule-evaluator.spec.ts` — pure evaluator: min-minutes above/AT(inclusive)/below → PRESENT/PRESENT/PARTIAL; min-percent against effective length; combined rule; zero → ABSENT; same inputs → same verdict (reproducible, server-authoritative — a client cannot assert PRESENT, FR-011). **SC-004** (core boundary + reproducibility).
- [X] T033 [P] [US2] [test] `apps/api/test/us2-attendance-present-threshold.spec.ts` — end-to-end through derivation: a participant whose segment-sum is exactly the minimum → PRESENT; below → PARTIAL; reads the **segment-sum** (not wall-clock) credited duration from US1. **SC-004**.
- [X] T034 [P] [US2] [test] `apps/api/test/us2-completion-rule-default.spec.ts` — no rule configured → the recorded `SAFE_DEFAULT_ANY_PRESENCE` verdict (any presence → PRESENT; zero → ABSENT) so every session has a defined verdict; the default source is recorded on the record. **SC-004** (safe-default case).
- [X] T035 [P] [US2] [test] `apps/api/test/us2-effective-length-basis.spec.ts` — a percentage rule against an atypical session (very short / over-run) computes against the documented effective length deterministically. (FR-013)

**Checkpoint**: US1+US2 give a reproducible, server-authoritative derived verdict.

---

## Phase 5: User Story 4 — Educator/admin views & exports attendance for a date range as audited CSV/PDF (Priority: P1)

> Sequenced before US3/US5 because it is P1 and the report read it builds (`AttendanceReportService`) is reused by the override (US3) response and the certificate report. The export-audit (US7 for exports) is included here.

**Goal**: a composed, role-/tenant-scoped report (per-session + date-range, filterable) and server-produced CSV + PDF exports, with each export an audited artifact (event + `AttendanceExport` row); empty range → valid empty artifact.

**Independent Test**: record attendance across sessions in a range; view + filter by session/participant/date; export CSV + PDF (faithful/self-describing); assert export audited; empty range valid; cross-org sees none; host own-scope only.

### Implementation

- [X] T036 [P] [US4] Create `apps/api/src/attendance/attendance-report.service.ts` — composed read over `AttendanceRecord` through `TenantPrismaService` (`@OrgScoped`): per-session and date-range, filters (`meetingId`/`mediaSessionId`/`participantKey`/`from`/`to`/`verdict`) intersecting, keyset pagination; Host own-scope via a `Meeting.hostAccountId` filter. Reads are NOT audited. (FR-019; contracts/attendance-report.md)
- [X] T037 [P] [US4] Create `apps/api/src/attendance/attendance-csv.ts` — a pure serializer (mirror `consent-export.ts` `csvField`/RFC-4180): header `subject_kind,subject_id,subject_name,meeting_id,session_date,first_join,last_leave,credited_minutes,breakout_minutes,late_join,early_leave,derived_verdict,effective_verdict,participation_score,certificate_status`; header row always present; zero data rows for empty. (FR-020; contracts/exports.md)
- [X] T038 [P] [US4] Create `apps/api/src/attendance/attendance-pdf.ts` — a dependency-free, deterministic server-rendered PDF writer (the repo's hand-rolled-SHA-256 precedent; NO new runtime dependency, R6): header (org name, scope/date-range, generated-at), a table of the same columns, multi-page on overflow, an empty-state line for an empty range. Returns bytes. (FR-020; plan R6)
- [X] T039 [P] [US4] Create `apps/api/src/attendance/participation-score.ts` — a pure, bounded (0..100), non-content score from presence signals (`proportionPresent`, `continuity` from `segmentCount`, `joinedBreakout`) with the PII-free `scoreInputs` it surfaces; never inspects content. Wire into derivation (T020/T031). (FR-018)
- [X] T040 [US4] Create `apps/api/src/attendance/attendance-export.service.ts` — runs the report query (Host own-scope), serializes via CSV/PDF, writes an `AttendanceExport` row, and emits `attendance.exported` through the 009 recorder (SESSION scope → target `MediaSession`; DATE_RANGE → org/meeting); returns artifact bytes/string + rowCount. (FR-021; contracts/exports.md)
- [X] T041 [US4] Create `apps/api/src/attendance/attendance-admin.controller.ts` with the report + export routes: `GET /orgs/:orgId/attendance` (`@OrgScoped`, `@RequirePermission('attendance:read')`) and `GET /orgs/:orgId/attendance/export` (`@RequirePermission('attendance:read')`, `@Header('cache-control','no-store')`, `format` required, content-type by format). `@nestjs/swagger` decorators (OpenAPI 3.1). (contracts/attendance-report.md, exports.md)

### Tests for User Story 4

- [X] T042 [P] [US4] [test] `apps/api/test/attendance-csv.spec.ts` — pure CSV: faithful columns, RFC-4180 quoting of names with commas/quotes, header-only for empty input. (FR-020)
- [X] T043 [P] [US4] [test] `apps/api/test/attendance-pdf.spec.ts` — the PDF bytes start with `%PDF-`, are deterministic for fixed input, self-describe (org/scope present), and render an empty-state line for zero rows. (FR-020)
- [X] T044 [P] [US4] [test] `apps/api/test/us4-attendance-report-filters.spec.ts` — report reflects derived durations/verdicts/flags/score; filtering by session, by participant, by date range, and combined filters return exactly the matching rows. **SC-007**.
- [X] T045 [P] [US4] [test] `apps/api/test/us4-attendance-export-audited.spec.ts` — CSV and PDF exports are produced server-side and faithful; each generation writes an `AttendanceExport` row AND emits `attendance.exported` (actor/scope/format/rowCount); an empty range yields a valid empty artifact (HTTP 200) still audited (`rowCount:0`). **SC-007**.
- [X] T046 [P] [US4] [test] `apps/api/test/us4-attendance-report-tenant-ownership.spec.ts` — a viewer from another org sees NONE of this org's rows (foreign `:orgId` → 404); a Host sees only their own sessions (own-scope filter, not another host's rows); an Auditor may view+export (read) but holds no manage. **SC-007/SC-014** (report/export surfaces).
- [X] T047 [P] [US4] [test] `apps/api/test/participation-score.spec.ts` — bounded 0..100, derived only from the declared non-content inputs, `scoreInputs` surfaced; identical inputs → identical score. (FR-018)

**Checkpoint**: US1+US2+US4 = the headline deliverable (accurate, reportable, exportable, audited attendance).

---

## Phase 6: User Story 3 — A host verifies attendance and can override a derived verdict (audited) (Priority: P2)

**Goal**: a host overrides a single participant's verdict; the derived value is the default; the override is explicit, attributed, audited, leaves the derived segments intact, and is preserved across re-derivation; non-host/auditor/cross-tenant/cross-session attempts are denied + recorded.

**Independent Test**: override a borderline record to PRESENT; assert effective=PRESENT, derived segments unchanged, prior-derived+actor+time+reason recorded, audited, re-derivation preserves it; non-host/auditor/cross-tenant/cross-session → 403 recorded.

### Implementation

- [X] T048 [P] [US3] Create `apps/api/src/attendance/attendance-override.service.ts` — resolve the `AttendanceRecord` (tenant-scoped; Host own-scope via `Meeting.hostAccountId`); set `overrideVerdict`/`priorDerivedVerdict`/`overrideByAccountId`/`overrideAt`/`overrideReason` WITHOUT touching segments or derived fields; emit `attendance.overridden` (target `MediaSession`); overriding to the same verdict is a no-op. A non-host/out-of-scope actor → 403 + `attendance.action_denied`. (FR-014/FR-015/FR-016; contracts/attendance-override.md)
- [X] T049 [US3] Add `POST /orgs/:orgId/attendance/:recordId/override` to `attendance-admin.controller.ts` (`@OrgScoped`, `@RequirePermission('attendance:manage')`, `OverrideAttendanceDto`) returning the updated report item. (contracts/attendance-override.md)

### Tests for User Story 3

- [X] T050 [P] [US3] [test] `apps/api/test/us3-attendance-override.spec.ts` — override not-present→present sets the effective verdict, retains the derived segments AND the prior derived verdict, records actor/time/old/new/reason, and emits `attendance.overridden`; no override ⇒ effective=derived (opt-in). **SC-006**.
- [X] T051 [P] [US3] [test] `apps/api/test/us3-override-preserved-on-rederive.spec.ts` — after an override, re-running finalize/derivation refreshes `derivedVerdict` but **preserves** `overrideVerdict` so `effectiveVerdict` is stable (R4; FR-017 — a recorded override is never silently discarded by a later derivation); and certificate eligibility follows the effective verdict. **SC-006** (re-derivation preservation).
- [X] T052 [P] [US3] [test] `apps/api/test/us3-override-authz.spec.ts` — override attempts by a participant, an **auditor** (read-only), an unrelated member, a host on a session they do not own, and a cross-tenant actor are ALL denied (403) and the denial is recorded; auditor never holds `attendance:manage`. **SC-006** (negative authorization).

**Checkpoint**: the human-in-the-loop verdict correction is in place and audited.

---

## Phase 7: User Story 8 — Fulfilling feature 011's ATTENDANCE/CERTIFICATE required-step seams (Priority: P2)

> The finalize service (which makes the verdict satisfiable) lives here because it is the engine US8 proves 011 flows through; it is also consumed by US5 issuance. Built after US2 (the verdict) and US3 (override precedence) so the real verdict is complete.

**Goal**: a finalize operation derives + evaluates a whole session (idempotent, preserves overrides, sets `finalizedAt`), making the 011 `ATTENDANCE` verdict port return ALLOWED; the real `AttendanceVerdictAdapter` replaces the safe default so 011's step satisfies with the real source — without reshaping 011, and 011's gate still blocks an unsatisfied step.

### Implementation

- [X] T053 [US8] Create `apps/api/src/attendance/attendance-verdict.adapter.ts` implementing `templates/attendance-verdict.port.ts` via the raw global PRISMA (NO `TemplatesModule → AttendanceModule` import cycle): for `ATTENDANCE` return ALLOWED with `source:'ATTENDANCE_FINALIZED'` when the session's `AttendanceRecord`s are finalized (`finalizedAt` set), else BLOCKED; for `CERTIFICATE` return ALLOWED with `source:'CERTIFICATES_ISSUED'` when issuance has run for the session's present subjects, else BLOCKED. (FR-027; plan R7)
- [X] T054 [US8] Repoint the 011 binding to the real adapter: in `apps/api/src/attendance/attendance.module.ts` provide+export `AttendanceVerdictAdapter` + `{ provide: ATTENDANCE_VERDICT_PORT, useExisting: AttendanceVerdictAdapter }`; in `apps/api/src/templates/templates.module.ts` import `AttendanceModule` and repoint `ATTENDANCE_VERDICT_PORT` to `useExisting: AttendanceVerdictAdapter` (the `ConsentModule`→Templates `TEMPLATE_CONSENT_GATE_PORT` precedent — `RequiredStepsService`/`MeetingRequiredStep` unchanged). Confirm acyclic (the adapter reads only PRISMA). (FR-028; Article XI)
- [X] T055 [US8] Create `apps/api/src/attendance/attendance-finalize.service.ts` — idempotent finalize: derive every record (preserving overrides), evaluate, set `finalizedAt` (guarded), optionally trigger certificate issuance (US5), emit `attendance.finalized` (target `MediaSession`; counts in `newValue`); concurrent finalizes converge (unique upsert + guarded `finalizedAt`). (FR-032; contracts/attendance-finalize.md)
- [X] T056 [US8] Add the finalize endpoints: `POST /orgs/:orgId/sessions/:mediaSessionId/attendance:finalize` (`@OrgScoped`, `@RequirePermission('attendance:manage')`, Host own-scope) on `attendance-admin.controller.ts`, AND the token-in-handler variant `POST /sessions/:mediaSessionId/attendance:finalize` (host token in-body, the recording-surface precedent) on a new `apps/api/src/attendance/attendance.controller.ts`. Same semantics. (contracts/attendance-finalize.md)

### Tests for User Story 8

- [X] T057 [P] [US8] [test] `apps/api/test/us8-attendance-step-seam-fill.spec.ts` — a meeting created from an 011 template declaring an `ATTENDANCE` (and `CERTIFICATE`) required step: before finalize the verdict port returns BLOCKED and 011's gate blocks the dependent action; after finalize (+ issuance) the `ATTENDANCE`/`CERTIFICATE` step satisfies with `satisfactionSource:'ATTENDANCE_FINALIZED'`/`'CERTIFICATES_ISSUED'` (the REAL engine, replacing `'RECORDED'`) — proving 011 now flows through this feature. **SC-011**.
- [X] T058 [P] [US8] [test] `apps/api/test/us8-011-unchanged.spec.ts` — 011's required-step declaration, gating, and `MeetingRequiredStep` row shape are unchanged (this feature supplies only the verdict); 011's gate still blocks an unsatisfied step (the verdict that lets it pass is the only new input). **SC-011** (no-reshape guard).
- [X] T059 [P] [US8] [test] `apps/api/test/us8-finalize-idempotent.spec.ts` — repeated and concurrent `:finalize` for the same session converge: no double-finalize, the record set is stable, `attendance.finalized` semantics hold; overrides survive. **SC-013** (finalize half).

**Checkpoint**: 011's seam safe default is replaced by the real engine, proven by a test.

---

## Phase 8: User Story 5 — Verifiable, idempotent certificates issued only to qualifying attendees (Priority: P1)

**Goal**: issue a certificate to each effective-PRESENT subject (incl. override-present) and to no other; idempotent per (org, session, subject); carries verifiable details + a verify token (QR/verify link); issuance audited.

**Independent Test**: evaluate so some qualify; issue; assert one cert per qualifier and none for non-qualifiers; re-run → zero duplicates; each carries subject/session/criteria/issuedAt + verify token/QR; override-present subject is eligible.

### Implementation

- [X] T060 [P] [US5] Create `apps/api/src/attendance/certificate-qr.ts` — a dependency-free QR **SVG** generator for the verify URL (no raster lib, no browser; R6); returns an `<svg>` string. (FR-024; plan R6)
- [X] T061 [US5] Create `apps/api/src/attendance/certificate.service.ts` — idempotent issuance for all effective-PRESENT subjects of a session: generate a high-entropy opaque raw token, store ONLY `sha256(token)` as `verifyTokenHash`, upsert `Certificate` keyed by the unique `(organizationId, mediaSessionId, subjectKey)` (a re-run returns the existing identity, mints NO new token, `created` counts only this run), snapshot `criteriaMet` (PII-free), set `issuedByActorType`; emit `attendance.certificate_issued` per newly-created cert (target `MediaSession`); return the raw `verifyUrl` + `qrSvg` ONLY for newly-created items. Skip non-present subjects. (FR-022/FR-023/FR-024; contracts/certificates.md)
- [X] T062 [US5] Add issuance routes: `POST /orgs/:orgId/sessions/:mediaSessionId/certificates:issue` (`@RequirePermission('attendance:manage')`, Host own-scope) on `attendance-admin.controller.ts`; wire `attendance-finalize.service.ts` (T055) to call issuance when `issueCertificates` / a `CERTIFICATE` step is present. (contracts/certificates.md, attendance-finalize.md)

### Tests for User Story 5

- [X] T063 [P] [US5] [test] `apps/api/test/us5-certificate-issuance.spec.ts` — a certificate is created for every effective-PRESENT subject and NO non-present subject; each carries subject(as issued)/session/criteriaMet/issuedAt and a verify token surfaced as `verifyUrl` + `qrSvg`; attributed to member/guest identity and tenant-scoped; issuance emits `attendance.certificate_issued`. **SC-008/SC-009** (issuance half).
- [X] T064 [P] [US5] [test] `apps/api/test/us5-certificate-idempotent.spec.ts` — re-running issuance creates ZERO duplicates (one identity per subject+session), mints no new token for an already-issued cert (`created:0`, `verifyUrl` omitted on re-run). **SC-008** (idempotency).
- [X] T065 [P] [US5] [test] `apps/api/test/us5-certificate-override-eligibility.spec.ts` — a subject made PRESENT only by a host override (US3) IS eligible and receives one certificate on the next issuance without duplicating already-certified subjects. **SC-008** (effective-verdict eligibility).
- [X] T066 [P] [US5] [test] `apps/api/test/certificate-qr.spec.ts` — the QR SVG is a well-formed `<svg>` encoding the verify URL deterministically (dependency-free). (FR-024/R6)

**Checkpoint**: certificates issue correctly and idempotently for the right subjects.

---

## Phase 9: User Story 6 — Anyone can verify a certificate; revocation invalidates it (Priority: P2)

**Goal**: a public verify-by-token returns valid / not-valid (unknown/revoked) with ONLY non-sensitive details (always 200, data-minimized, tenant-isolated by construction); a permitted actor revokes (verifies not-valid thereafter; issuance record persists; attributed + audited).

**Independent Test**: issue then verify token → valid + non-sensitive details; unknown token → not-valid; revoke → verify not-valid-revoked while issuance persists; verification leaks no other org data; unauthenticated third party can verify; revocation audited.

### Implementation

- [X] T067 [P] [US6] Create `apps/api/src/attendance/certificate-verify.service.ts` — resolve a certificate by `sha256(:token) = verifyTokenHash` (raw token never stored): ISSUED → `{ valid:true, status:'VALID', subjectDisplayName, session{meetingTitle,sessionDate}, criteriaMet, issuedAt }`; REVOKED → `{ valid:false, status:'NOT_VALID_REVOKED', ... , revokedAt }`; unknown → `{ valid:false, status:'NOT_VALID_UNKNOWN' }`. No org context accepted or leaked; NOT audited (a read). (FR-025; contracts/certificate-verify.md)
- [X] T068 [P] [US6] Create the public controller `apps/api/src/attendance/certificate-verify.controller.ts` — `@Public()` `GET /verify/certificates/:token`, ALWAYS 200 (forged token = `valid:false`, never 404; a non-base64url token → 400 `VALIDATION_ERROR`). (contracts/certificate-verify.md)
- [X] T069 [US6] Add revocation to `certificate.service.ts` + a route `POST /orgs/:orgId/certificates/:certificateId/revoke` (`@RequirePermission('attendance:manage')`, Host own-scope) on `attendance-admin.controller.ts`: flip `status→REVOKED` (issuance facts persist — issued-then-revoked retained), record `revokedAt`/`revokedByAccountId`/`revokeReason`, emit `attendance.certificate_revoked`; revoking an already-revoked cert is an idempotent no-op (same body, no second event). Add the list route `GET /orgs/:orgId/certificates` (`@RequirePermission('attendance:read')`, Host own-scope, filters). (FR-026; contracts/certificates.md)

### Tests for User Story 6

- [X] T070 [P] [US6] [test] `apps/api/test/us6-certificate-verify.spec.ts` — verifying a genuine token → valid + ONLY the non-sensitive details (no orgId, no token hash, no other certs, no content); an unknown/forged token → `NOT_VALID_UNKNOWN` (always 200); the payload is data-minimized; an **unauthenticated** caller can verify. **SC-009/SC-014** (verify + data-minimization).
- [X] T071 [P] [US6] [test] `apps/api/test/us6-certificate-revoke.spec.ts` — revoking makes the cert verify as `NOT_VALID_REVOKED` thereafter; the issuance record persists; revocation is attributed and emits `attendance.certificate_revoked`; an already-revoked revoke is a no-op (no second event); a non-permitted/auditor/cross-tenant revoke → 403/404 recorded. **SC-010/SC-014**.

**Checkpoint**: certificates are publicly verifiable and revocable; the certificate lifecycle is complete.

---

## Phase 10: User Story 7 — Attendance/certificate events are tamper-evident and on the session timeline (Priority: P1)

> Each emit was implemented inline with its action (T040/T048/T055/T061/T069). This phase proves the end-to-end tamper-evidence, timeline placement, payload scrub, and tenant isolation across ALL five event types in one suite (the `*-audit-coverage` precedent).

**Goal**: finalization, override, issuance, revocation, and export each record through the 009 recorder (hash-chained, attributed, correlated), appear on the 009 per-session timeline in chronological order where session-scoped, carry facts only, and are tenant-isolated.

### Tests for User Story 7

- [X] T072 [P] [US7] [test] `apps/api/test/attendance-audit-catalog.spec.ts` — every `ATTENDANCE_ACTIONS` entry is in the recorder's `KNOWN_ACTIONS` and each typed constructor in `attendance-events.ts` produces a structurally valid event (the `*-audit-catalog` precedent). (FR-029)
- [X] T073 [P] [US7] [test] `apps/api/test/us7-attendance-audit-coverage.spec.ts` — drive finalize → override → issue → revoke → export and assert each emitted exactly one corresponding `attendance.*` event through the 009 recorder (present in the hash-chained store, attributed, correlated, with the right actor/action/target). **SC-012**.
- [X] T074 [P] [US7] [test] `apps/api/test/us7-attendance-timeline.spec.ts` — the session-scoped events (finalized/overridden/certificate_issued/revoked + a SESSION-scoped export) appear on the 009 per-session timeline for `:mediaSessionId` in chronological order alongside other session events (… recording stop → attendance finalized → certificate issued → end) where session-scoped (FR-030). **SC-012**.
- [X] T075 [P] [US7] [test] `apps/api/test/us7-attendance-audit-scrub.spec.ts` — every attendance audit payload carries facts only (ids/counts/verdict labels/scope/format/optional reason) and NEVER a raw token, secret, or content (the recorder's forbidden-key scrub is defense-in-depth); a cross-org viewer sees NONE of these events (tenant isolation inherited from 009). **SC-012/SC-014** (payload + isolation).

**Checkpoint**: this feature's evidence is part of the single tamper-evident audit narrative.

---

## Phase 11: Contract emission & client regeneration (gate between backend and frontend)

**Purpose**: Emit the OpenAPI contract and regenerate the committed client so frontends can consume typed paths (Articles XI/XIX). MUST follow all backend endpoints (T041/T049/T056/T062/T068/T069) and precede all frontend tasks.

- [X] T076 Emit the contract: `pnpm --filter @repo/api openapi:emit` → confirm `apps/api/openapi.json` carries the `attendance` + `verify` paths with the DTO schemas. Then `pnpm --filter @repo/api-client generate` → regenerate and COMMIT `packages/api-client/src/schema.ts`. (Article XI/XIX; quickstart §2)
- [X] T077 [P] [test] `packages/api-client/src/index.test.ts` — extend (or add an attendance case) asserting the generated client exposes the attendance report/export/finalize/override/certificate paths and the public verify path (a smoke type/path check, the existing index.test precedent). (Article XIX)

---

## Phase 12: Frontend — admin report/certificate UI (US4/US5/US6/US3 surfaces)

**Purpose**: the admin attendance report (date-range filter), CSV/PDF export, host override toggle, certificate issuance/preview/revoke — all via `@repo/api-client`, accessible (WCAG 2.2 AA — status never color-only), i18n (en+hi), MSW-mocked tests (Article XX).

- [X] T078 [P] Add MSW handlers for the attendance endpoints (report/export/finalize/override/certificates list+issue+revoke) to `apps/admin/src/test/msw.ts`, generated from the OpenAPI contract (openapi-msw). (Article XX)
- [X] T079 [P] Create `apps/admin/src/hooks/use-attendance.ts` — TanStack Query v5 hooks over `@repo/api-client` (report query, export download, finalize, override mutation, certificates list/issue/revoke). (the `use-consent-policies.ts`/`use-recordings.ts` precedent)
- [X] T080 [P] Add `attendance.*` i18n keys to `apps/admin/src/locales/en.ts` and `apps/admin/src/locales/hi.ts` (report labels, verdict statuses present/partial/absent, late/early, override dialog, certificate states issued/revoked, export buttons, verification result). (FR-035)
- [X] T081 Create the admin report page `apps/admin/src/pages/attendance/index.tsx` (+ `report.tsx`) — a navigable, accessible table (verdict/validity as explicit text label/badge, never color-only), date-range + session/participant/verdict filters, CSV/PDF export buttons. (the `pages/consent/acceptances.tsx` precedent; FR-019/FR-020/FR-035)
- [X] T082 Create the override + certificate controls `apps/admin/src/pages/attendance/override.tsx` and `certificates.tsx` — host override toggle/dialog (verdict + reason), certificate issuance/preview (QR/verify link) + revoke, all guarded by the RBAC table for hide/disable (never to authorize). (FR-014/FR-022/FR-026)

### Tests for the admin UI

- [X] T083 [P] [US4] [test] `apps/admin/src/pages/attendance/report.test.tsx` — renders the report from MSW, filters by date range/session/participant, triggers CSV+PDF export; verdict shown as text (not color-only); en+hi keys resolve. **SC-007/SC-016**.
- [X] T084 [P] [US3] [test] `apps/admin/src/pages/attendance/override.test.tsx` — the override dialog submits a verdict+reason and reflects the new effective verdict; the control is disabled for a role lacking `attendance:manage` (UI hint only). **SC-006/SC-016**.
- [X] T085 [P] [US5] [test] `apps/admin/src/pages/attendance/certificates.test.tsx` — issuance lists certificates with the verify link/QR; revoke flips status to REVOKED; statuses are explicit text. **SC-008/SC-010/SC-016**.
- [X] T086 [P] [test] `apps/admin/src/locales/attendance-i18n.test.ts` — every `attendance.*` key exists in BOTH `en.ts` and `hi.ts` (the `audit-i18n.test.ts` precedent). **SC-016**.

---

## Phase 13: Frontend — web participant self-view + public certificate verify (US1/US5/US6 surfaces)

**Purpose**: a participant's own attendance/certificate self-view and the public (no-account) certificate verify page.

- [X] T087 [P] Add MSW handlers for the self-view (`/sessions/:id/attendance/me`, `/accounts/me/certificates`) and the public verify (`/verify/certificates/:token`) to `apps/web/src/test/msw.ts`. (Article XX)
- [X] T088 [P] Create `apps/web/src/hooks/use-attendance.ts` — TanStack Query hooks for the self-view + the public verify (the latter unauthenticated). (the `use-required-steps.ts` precedent)
- [X] T089 [P] Add `attendance.*` i18n keys to `apps/web/src/locales/en.ts` and `apps/web/src/locales/hi.ts` (own attendance labels, certificate, verification valid/not-valid messages). (FR-035)
- [X] T090 Create the participant self-view `apps/web/src/pages/attendance/me.tsx` — the caller's own attendance record + own certificates (verify link) for a session; own-only. (FR-033; contracts/attendance-report.md self-view)
- [X] T091 Create the public verify page `apps/web/src/pages/attendance/verify.tsx` at route `/verify/certificates/:token` — renders valid / not-valid (unknown/revoked) as an explicit text label + icon (never color-only), shows only the non-sensitive details, all strings via en+hi; NO login required. (contracts/certificate-verify.md; FR-035)

### Tests for the web UI

- [X] T092 [P] [US6] [test] `apps/web/src/pages/attendance/verify.test.tsx` — the public page renders valid + non-sensitive details from MSW, renders not-valid for unknown and revoked tokens, conveys validity by text (not color-only), needs no auth; en+hi resolve. **SC-009/SC-016**.
- [X] T093 [P] [US1] [test] `apps/web/src/pages/attendance/me.test.tsx` — the self-view shows only the caller's own record/certificate; never another participant's. **SC-014** (self-view scope) / **SC-016**.

---

## Phase 14: Polish & cross-cutting concerns

- [X] T094 [P] Create the retention seam `apps/api/src/attendance/attendance-retention.port.ts` (mirror `recording/recording-retention-policy.port.ts`): a safe default that does NOT auto-delete attendance/certificates/artifacts prematurely (they are evidence/credentials); any retention action is recorded; the value/legal-hold admin remains feature 014's. Bind the safe default in `attendance.module.ts`. (FR-034; plan "Deferred dependencies")
- [X] T095 [P] [test] `apps/api/test/attendance-retention-default.spec.ts` — the retention seam's safe default takes no premature deletion and records any retention action; the value/hold admin is not built here. **SC-015**.
- [X] T096 [P] [test] `apps/api/test/us4-attendance-concurrency.spec.ts` — concurrent finalize + issue + export for the same session converge with zero double-finalize/double-issue/forked-result/duplicate-certificate (the idempotency keys + guarded upserts). **SC-013** (issue/export half, completing T059).
- [X] T097 [P] [test] `apps/api/test/attendance-tenant-isolation.spec.ts` — a consolidated tenant-isolation suite across EVERY surface (report, export, certificate verify-by-id/list, override, finalize): no cross-org read/write; the public verify returns only that cert's non-sensitive details; foreign ids → 404. **SC-014**.
- [X] T098 Update the agent context: run the managed Spec Kit context refresh so `CLAUDE.md`'s plan pointer references this feature (skip the spec-kit extension hooks per the orchestrator). (plan Phase 1 "Agent context")
- [X] T099 Run the quickstart end-to-end ([quickstart.md](./quickstart.md) §3–§9) to validate the full path (presence→finalize→override→certificate→export→009 timeline→011 seam) against the dev DB. (acceptance smoke)
- [X] T100 Run the full gates from repo root and make them green: `pnpm -r typecheck && pnpm -r lint && pnpm -r build`, then (with `DATABASE_URL` set) `pnpm -r --workspace-concurrency=1 test`. Re-run `pnpm --filter @repo/api test` on a Windows "Worker exited unexpectedly" with no `× test name` failure (infra flake, accept the first clean pass); re-run a single admin/web package in isolation to clear load-induced UI-timeout flakiness. (Article XVIII; quickstart §10)

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (Phase 1)**: no dependencies — start immediately. T001→T002 ordered (catalog before allowlist); T003/T004/T005 are [P].
- **Foundational (Phase 2)**: depends on Setup. T006→T007→T008 ordered (schema → migration → guards). The 004 seam (T009→T010/T011) and the 011 seam (T012→T013→T014) and DTOs (T015/T016) are independent waves. **BLOCKS all user stories.**
- **User Stories (Phases 3–10)**: all depend on Foundational. Recommended order = priority + data flow: **US1 (P1) → US2 (P1) → US4 (P1) → US3 (P2) → US8 (P2) → US5 (P1) → US6 (P2) → US7 (P1, proof suite)**. (US4 before US3/US5 because its report read is reused; US8's finalize engine precedes US5 issuance; US7 proves emits added inline.)
- **Contract regen (Phase 11)**: depends on ALL backend endpoints (T041/T049/T056/T062/T068/T069). Precedes ALL frontend.
- **Frontend (Phases 12–13)**: depend on Phase 11. Admin and web are independent of each other.
- **Polish (Phase 14)**: after the stories it consolidates (T096/T097 after US5/US6; T094/T095 standalone). T098–T100 last.

### Critical seam ordering (build-order obligations)

- **004 presence capture**: T009 (port + no-op) → T010/T011 (invoke in media) → T017/T018/T019 (real recorder/adapter, bound by forwardRef). The ledger no-ops until US1 binds it; US1 tests (T027) prove capture.
- **011 verdict seam (this feature OWNS it)**: T012 (port + `RECORDED` default) → T013 (delegate) → T014 (default unchanged) → **T053/T054 (real adapter repointed)** → T057/T058 (prove 011 flows through the real engine, declaration unchanged). This is the "replace the stub, prove it flows through" obligation.

### Within each user story

- Pure helpers/services before the controller route; the route before its endpoint test; emits implemented inline, proven end-to-end in US7.
- Models/migration (Foundational) before any service that reads them.

---

## Parallel execution examples

```text
# Phase 1 (after T001→T002): the independent catalog/module tasks
T003 (rbac.ts)  ‖  T004 (attendance-events.ts)  ‖  T005 (module shell + app.module)

# Phase 2: the three independent foundational waves (after T006→T007→T008)
[004 seam] T009 → T010 ‖ T011        [011 seam] T012 → T013 → T014        [DTOs] T015 ‖ T016

# US1 implementation (after Foundational): the [P] services
T017 (segment-recorder) ‖ T018 (presence adapter)   then T019 (forwardRef bind) → T020 (derivation) → T021 (mappers/service)

# US1 tests (all [P], after T022 helpers land)
T023 ‖ T024 ‖ T025 ‖ T026 ‖ T027

# US4 pure artifacts (all [P])
T037 (csv) ‖ T038 (pdf) ‖ T039 (score) ‖ T042 (csv test) ‖ T043 (pdf test) ‖ T047 (score test)

# Admin UI (after T076 regen): the [P] scaffold
T078 (msw) ‖ T079 (hook) ‖ T080 (i18n)   then T081 → T082 → tests T083 ‖ T084 ‖ T085 ‖ T086
```

---

## Implementation strategy

### MVP scope (the P1 spine)

US1 + US2 + US4 deliver the headline: **accurate segment-sum attendance, a server-authoritative "present" verdict, and an audited CSV/PDF report/export**. This is the demoable MVP (the prompt-pack note: "MVP = attendance logs; Exports + threshold present = V1"). Stop and validate after US4.

### Incremental delivery

1. Setup + Foundational (schema, both seams, DTOs) → foundation ready.
2. US1 → derive the segment-sum record (test independently) → MVP core.
3. US2 → server-side "present" verdict.
4. US4 → report + audited CSV/PDF export → **MVP demo**.
5. US3 → host override (audited, preserved).
6. US8 → fill the 011 seam with the real verdict (build-order obligation).
7. US5 → idempotent verifiable certificates.
8. US6 → public verify + revoke.
9. US7 → prove tamper-evidence + timeline placement across all events.
10. Frontend (admin + web) → the human surfaces (accessible + i18n + MSW).
11. Polish → retention seam, concurrency/tenant consolidation, agent context, quickstart, gates.

### SC → task coverage map (Article XV — every acceptance criterion has a test)

| SC | Proving task(s) |
|---|---|
| SC-001 (derived, reconciles, re-derive identical) | T025 |
| SC-002 (segment-sum, not wall-clock; reconnect+breakout) | T024 |
| SC-003 (segment union normalization) | T023 |
| SC-004 ("present" threshold, inclusive, reproducible, safe default) | T032, T033, T034 |
| SC-005 (no-show distinct) | T026 |
| SC-006 (override correct/attributed/audited + preserved + negative-authz) | T050, T051, T052 |
| SC-007 (report/filter/export faithful, audited, empty-range, tenant/ownership) | T044, T045, T046, T083 |
| SC-008 (certificates only for qualifiers, idempotent, override-eligible) | T063, T064, T065, T085 |
| SC-009 (verifiable details, verify/forge, data-minimized) | T063, T070, T092 |
| SC-010 (revocation attributed/audited, issuance persists) | T071, T085 |
| SC-011 (011 seam filled by real engine, 011 unchanged, gate holds) | T057, T058 |
| SC-012 (tamper-evident + on timeline + facts only) | T072, T073, T074, T075 |
| SC-013 (server-authoritative idempotent finalize/issue/export converge) | T059, T096 |
| SC-014 (zero cross-org exposure across all surfaces; public verify minimal) | T046, T070, T071, T075, T093, T097 |
| SC-015 (retention policy-governed, safe-by-default) | T095 |
| SC-016 (accessible + i18n surfaces) | T083, T084, T085, T086, T092 |

---

## Notes

- **Tests**: API tests are flat in `apps/api/test/*.spec.ts`; frontend tests are colocated `*.test.tsx` with MSW from the OpenAPI contract. Set `DATABASE_URL` to the dev DB for DB-hitting runs.
- **[P]** = different files, no incomplete-dependency in the same wave. Tasks touching the SAME file (e.g. T041/T049/T056/T062/T069 all on `attendance-admin.controller.ts`; T040/T048/T055/T061/T069 each add an emit) are sequential within their story.
- **No `any`, no `console.log`** (lint-enforced). Runtime validation at every boundary (class-validator DTOs + Zod for the 011 template-snapshot completion rule).
- **Article XI**: 011's `RequiredStepsService`/`MeetingRequiredStep` and 004's `media.service.ts` external behavior are UNCHANGED — the only additions are the two ports + their bindings.
- Commit after each task or logical group; stop at any checkpoint to validate a story independently.
