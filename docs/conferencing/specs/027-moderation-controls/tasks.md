## Phase 1 — Schema + shared (foundational)
- T001 schema.prisma: add AbuseReport/AbuseReportEvent/HandRaiseRequest/HandRaiseEvent models + enums; add EJECTED to LobbyArrivalState; add forceMutedAt/forceMutedByAccountId/ejectedAt/ejectedByAccountId to ParticipantMediaState; back-relations. [P with T002]
- T002 packages/shared/src/audit.ts: MODERATION_ACTIONS const + ModerationAction type + union member; index.ts re-export. [P]
- T003 `prisma migrate dev --create-only --name 027_moderation`; hand-add append-only triggers (abuse_report, abuse_report_event, hand_raise_event) to migration.sql tail + migrations-extra/append_only.sql; `prisma migrate dev`. (depends T001)
- T004 audit-recorder.service.ts: spread ...MODERATION_ACTIONS into KNOWN_ACTIONS. (depends T002)
- T005 apps/api/src/audit/moderation-events.ts: typed PII-free builders for all 12 actions. (depends T002)

## Phase 2 — Ports + DTOs
- T006 moderation-media.port.ts: ModerationMediaPort + MODERATION_MEDIA_PORT + MockModerationMediaAdapter. [P]
- T007 dto/moderation.dto.ts: all request/response DTOs (explicit @ApiProperty types). [P]
- T008 session-realtime.port.ts: add handRaised/handLowered/abuseReported (staff-scoped where applicable); update Noop adapter + gateway + test RecordingSessionRealtimeAdapter (media-helpers.ts). (depends T007)

## Phase 3 — Services + controllers
- T009 moderation.service.ts (force-mute/unmute/eject; default-deny; EJECTED + media-effect port; deltas + audit). (depends T003,T005,T006,T008)
- T010 media.service.ts updateSelf guard (FORCE_MUTED) + roster excludes ejected; lobby.service.ts EJECTED non-live in findLiveArrival/tryReadmission. (depends T001)
- T011 hand-raise.service.ts (clone of ScreenShareRequestService). (depends T003,T005,T008)
- T012 abuse-report.service.ts (@Public file + @OrgScoped staff review via TenantPrismaService). (depends T003,T005)
- T013 moderation.controller.ts + hand-raise.controller.ts + abuse-report.controller.ts (@Public) + the @OrgScoped staff review controller. (depends T009,T011,T012)
- T014 media.module.ts: register controllers/services + bind MODERATION_MEDIA_PORT. (depends T013)
- T015 RBAC decision: default no-new-permission (staff list via session:read). If session:moderate is wired → update packages/shared/src/rbac.test.ts EXPECTED_MATRIX + MUTATING set. (depends T013)

## Status — COMPLETE (gate-green)

All phases delivered. Notable decisions taken during implementation:
- RBAC: `session:moderate` was reserved-but-ungranted → granted to {OWNER, ADMIN, HOST}
  (Owner/Admin org-wide, Host own-scope — the attendance:manage shape). Added to
  MUTATING_PERMISSIONS (review mutates report state), NOT PRIVILEGED. rbac.test.ts
  EXPECTED_MATRIX + the Session-permissions describe block updated; `pnpm --filter
  @repo/shared test` green (153).
- Hand-raise one-live-raise: a PARTIAL unique index `WHERE state = 'RAISED'` (hand-added
  in the migration — Prisma cannot express a partial unique) enforces the duplicate-409,
  while terminal rows are unconstrained so raise→lower→raise repeats cleanly.
- AbuseReport is append-only evidence (filed state immutable); the CURRENT review state is
  the latest append-only AbuseReportEvent.newState (the row's reportState column is never
  re-written — the DB trigger refuses it).
- Assistant moderator signal = an ACTIVE ASSISTANT org membership on the caller's account
  (the media plane has no first-class assistant token; a guest is never an assistant). The
  integration tests prove host-can / non-host-guest-cannot; the membership branch is the
  forward seam for a delegated assistant.

## Phase 4 — Tests + gate
- T016 moderation-helpers.ts REST helpers. [P]
- T017 us1-force-mute-eject.spec.ts (default-deny, sticky mute, EJECTED-cannot-rejoin-locked).
- T018 us2-hand-raise-queue.spec.ts (FIFO, dup-raise 409, per-row CAS, self-lower).
- T019 us3-abuse-report.spec.ts (append-only trigger, tenant isolation, PII-free audit, staff review).
- T020 moderation-audit-catalog.spec.ts (every action known + emitted).
- T021 specs/027-moderation-controls/{spec,plan,tasks}.md finalize.
- T022 emit openapi + api-client generate; run full gate (typecheck/lint/test/build).
