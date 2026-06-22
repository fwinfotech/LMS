# Requirements Checklist: Personal-Data Breach Notification (022)

**Purpose**: Map every FR and SC in [spec.md](../spec.md) to its **shipped** status + the safety-invariant test(s) that prove it. Feature 022 is built + merged to `main`; every item is **DONE**.

**Feature**: [spec.md](../spec.md) · **Implementation**: `apps/api/src/breach/*`, `apps/api/src/audit/breach-events.ts` · **Invariant tests**: `apps/api/test/breach-notification.spec.ts` (the loudly-named tests), `apps/api/src/breach/breach-cohort.service.spec.ts` (unit), `packages/shared/src/rbac.test.ts` (permission matrix).

## Content Quality

- [x] No implementation details leak into the spec's FRs/SCs (mechanism nouns — the 016 delivery seam, the 009 hash-chained recorder, `NotificationLog`/`BreachNotification` dedupe-key — denote owned/consumed seams per the build-order convention)
- [x] Focused on the DPDP s.8(6) Data-Fiduciary obligation (file → assess → notify → close)
- [x] All mandatory sections present (User scenarios, Functional requirements, Success criteria, Out of scope)

## Functional requirements → shipped status + proving test

- [x] **FR-001** Admin/Owner (`breach:manage`) MAY create; non-permitted → 403; foreign org → 404 — **DONE**. `breach.controller.ts` `@RequirePermission('breach:manage')`; proven by `RBAC-DEFAULT-DENY` (PARTICIPANT 403, AUDITOR 403 on manage) + `TENANT-ISOLATED-COHORT` (foreign id → 404 `BREACH_INCIDENT_NOT_FOUND`).
- [x] **FR-002** Cohort = DISTINCT accounts + (non-erased) guests from `AttendanceRecord` + `Recording.meetingId` + scoped `GuestIdentity`; never crosses org — **DONE**. `BreachCohortService.derive`; proven by the happy-path (`cohortAccountCount: 1, cohortGuestCount: 1`), `TENANT-ISOLATED-COHORT` (org B invisible to org A), and the unit `breach-cohort.service.spec.ts` (dedupe + recording→meeting folding).
- [x] **FR-003** Cohort counts persisted before any dispatch (no notify before assess) — **DONE**. `assess` writes `cohortAccountCount`/`cohortGuestCount` on the OPEN→ASSESSED flip; proven by `NO-NOTIFY-BEFORE-ASSESS` (notify on OPEN → 409, nothing dispatched).
- [x] **FR-004** One Board notice + one per principal THROUGH the 016 seam (no-live-send), recorded as notable — **DONE**. `BreachNotificationDispatcher.dispatchBoard`/`dispatchPrincipals` call `NotificationDeliveryService.deliver({ kind: BREACH_BOARD_NOTICE | BREACH_PRINCIPAL_NOTICE, auditNotable: true })`; proven by the happy-path ledger (3 rows: 1 BOARD + 2 PRINCIPAL, all `RECORDED`).
- [x] **FR-005** Dispatch idempotent: a re-fire → no second send, no duplicate ledger row — **DONE**. `dedupeKey {incidentId}:{audience}:{recipientRef}` (`@unique`) + the 016 `NotificationLog.dedupeKey`; proven by `IDEMPOTENT-DISPATCH` (notify twice → exactly 3 `BreachNotification` + 3 `NotificationLog`; second board audit `recordedCount: 0, dedupedCount: 1`).
- [x] **FR-006** Every transition emits a PII-free audit event via the 009 hash-chained recorder — **DONE**. `BreachEvents` (5 constructors) → `AuditRecorder.record`; proven by `AUDIT-COVERAGE-PII-FREE` (all five `breach.*` actions present).
- [x] **FR-007** The evidence ledger (`BreachNotification`) is DB-append-only; the incident status row is mutable by design — **DONE**. `breach_notification_no_update`/`no_delete` triggers (`append_only.sql`); proven by `APPEND-ONLY-BREACH-NOTIFICATION` (ledger UPDATE/DELETE reject; `breach_incident` UPDATE succeeds).
- [x] **FR-008** No audit payload / log line / Board notice carries a principal-identity list, recipient address, or the description body — **DONE**. `breach-events.ts` constructor shapes structurally exclude them; proven by `AUDIT-COVERAGE-PII-FREE` (`SECRET-XYZ` description, member name, guest name, notice address, guest id all absent from payloads).
- [x] **FR-009** An erased principal (`GuestIdentity.erasedAt` set) is excluded from the cohort, never re-contacted, recorded as an absence — **DONE**. `BreachCohortService` filters `erasedAt: null` (twice) + the dispatcher resolves-away null recipients; proven by `TENANT-ISOLATED-COHORT (erased guest)` (`cohortGuestCount: 0`, zero `recipientKind: 'GUEST'` ledger rows).

## Success criteria → shipped status + proving test

- [x] **SC-001** create→assess→notify→close green end-to-end with the five `breach.*` events, all PII-free — **DONE**. Proven by the happy-path lifecycle test + `AUDIT-COVERAGE-PII-FREE`.
- [x] **SC-002** notify() twice → second pass all DEDUPED; one `NotificationLog` + one `BreachNotification` per recipient — **DONE**. Proven by `IDEMPOTENT-DISPATCH`.
- [x] **SC-003** `breach_notification` UPDATE/DELETE refused by trigger; `breach_incident` UPDATE ok — **DONE**. Proven by `APPEND-ONLY-BREACH-NOTIFICATION`.
- [x] **SC-004** Auditor reads the trail, manages nothing — **DONE**. Proven by `RBAC-DEFAULT-DENY` (AUDITOR 200 on both GETs, 403 on create/assess/notify/close) + `packages/shared/src/rbac.test.ts` (`breach:read` absent from `MUTATING_PERMISSIONS`/`PRIVILEGED_PERMISSIONS`; `breach:manage` `{OWNER, ADMIN}` only).
- [x] **SC-005** Cohort is tenant-isolated and excludes erased guests — **DONE**. Proven by `TENANT-ISOLATED-COHORT` + `TENANT-ISOLATED-COHORT (erased guest)`.

## Constitution gates (from [plan.md](../plan.md))

- [x] Article VII (tenant isolation): every query carries `organizationId`; foreign org → 404 — proven by `TENANT-ISOLATED-COHORT`.
- [x] Article X (server-authoritative, idempotent): dispatch idempotent via the two unique dedupe guards — proven by `IDEMPOTENT-DISPATCH`.
- [x] Article XI (frozen seams): 016 `NotificationDeliveryService.deliver` + 009 `AuditRecorder.record` consumed UNCHANGED; only additive enum values + audit actions.
- [x] Article XIV (audit + PII-free): five hash-chained `breach.*` events, payloads ids/reference/status/severity/labels/counts only — proven by `AUDIT-COVERAGE-PII-FREE`.
- [x] Article XVI (reproducible DB): the `breach_notification` append-only DO-block authored in `migrations-extra/append_only.sql` + pasted into the migration tail.
- [x] Article XIX (frontends consume `@repo/api-client` only): API + DTO + contract regen; UI is a recorded follow-up.

## Notes / discrepancies (spec vs shipped)

- **Board address default.** `spec.md`/`tasks.md` mention `dpb@notifications.local`; the **shipped** env default (`apps/api/src/config/env.ts`) is `BREACH_BOARD_NOTICE_ADDRESS=dpb@notices.invalid`. Both are synthetic/non-routable (no-live-send) — documented here as shipped.
- **Lifecycle states.** The spec narrates `OPEN → ASSESSED → NOTIFIED → CLOSED`; the shipped enum + service additionally use an intermediate **`NOTIFYING`** state (set before dispatch so a crash mid-dispatch is observable, then advanced to `NOTIFIED`). Documented in [data-model.md](../data-model.md).
- **DEDUPED ledger status.** The `BreachNotificationStatus` enum declares `DEDUPED`, but a P2002 re-fire writes NO row — so `DEDUPED` is surfaced as a COUNT in the audit payload (`dedupedCount`), not persisted as a row status by the happy path. Persisted ledger rows are `RECORDED` (or `SUPPRESSED` if 016 suppressed).
- **Deferred (recorded, not built):** the `@Cron` 72h-deadline reminder sweeper (`BREACH_DEADLINE_SWEEP_ENABLED`), the web/admin UI surface, live Board/email transport — all recorded in [spec.md](../spec.md) "Out of scope" and [research.md](../research.md).

### Validation record (reverse-documentation, 2026-06-21)

Validated against the merged code: the controller's six routes + permissions match the contract excerpt; the two Prisma models + five enums + the two `NotificationKind` values match [data-model.md](../data-model.md); the `append_only.sql` `Feature 022` block installs only the `breach_notification` UPDATE/DELETE triggers (no `breach_incident` trigger); all six loudly-named invariant tests + the happy-path + the cohort unit spec exist and assert the behavior cited above.
