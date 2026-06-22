# Specification Quality & Traceability Checklist: In-Meeting Moderation Controls (027)

**Purpose**: Validate specification quality AND record that every FR/SC in [spec.md](../spec.md) is SHIPPED, each backed by a loudly-named safety-invariant test in the merged code. This is a reverse-documentation checklist — the feature is built and merged to `main`.
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] No implementation details (languages, frameworks, APIs) in the spec body
- [x] Focused on user value and business needs (host keeps a live meeting safe and orderly)
- [x] Written for non-technical stakeholders (US1–US3 are behavioral)
- [x] All mandatory sections completed (Summary, User Scenarios, Functional Requirements, Key Entities, Success Criteria, Out of Scope)

## Requirement Completeness

- [x] No [NEEDS CLARIFICATION] markers remain
- [x] Requirements are testable and unambiguous
- [x] Success criteria are measurable
- [x] All acceptance scenarios are defined
- [x] Edge cases are identified (ejected re-arrival locked vs unlocked; sticky self-unmute; duplicate raise; cross-tenant report)
- [x] Scope is clearly bounded (Out of Scope flags the live SFU wiring + sweepers + auto-classification)

## Feature Readiness

- [x] All functional requirements have shipped acceptance criteria
- [x] User scenarios cover primary flows (US1 force-mute/eject, US2 hand-raise queue, US3 abuse reporting)
- [x] Feature meets measurable outcomes defined in Success Criteria
- [x] The full slice is gate-green with NO live SFU

---

## Functional Requirements — shipped status + proving test

Test files under `apps/api/test/`. Invariant names are the loudly-named `it(...)`/INV labels in those files.

| FR | Requirement (abridged) | Status | Proving test (file · invariant) |
| --- | --- | --- | --- |
| FR-001 | Default-deny: only host or host-delegated assistant may moderate; any other actor → 403 + recorded `moderation.action_denied` | DONE | `us1-force-mute-eject.spec.ts` · **INV-DEFAULT-DENY** (403 `MODERATION_NOT_PERMITTED` + ≥2 `moderation.action_denied`); `us2-hand-raise-queue.spec.ts` · **INV-HOST-DECIDE**; `us3-abuse-report.spec.ts` · **INV-DEFAULT-DENY-STAFF** |
| FR-002 | Force-mute sets `micMuted` AND a host-mute marker; participant cannot self-unmute while host-muted; unmute clears it; idempotent | DONE | `us1-force-mute-eject.spec.ts` · **INV-FORCE-MUTE-STICKY** (set `micMuted`+`forceMutedAt`; self-unmute → 409 `FORCE_MUTED`; unmute restores self-control) |
| FR-003 | Eject → DISCONNECTED + `LobbyArrival.EJECTED`; ejected identity not auto-readmitted; locked room → `ROOM_LOCKED` | DONE | `us1-force-mute-eject.spec.ts` · **INV-EJECT-NONLIVE**, **INV-EJECTED-CANNOT-REJOIN-LOCKED**, **INV-EJECTED-NOT-AUTO-READMITTED** |
| FR-004 | Hand-raise queue: one live raise per identity (dup → 409); FIFO; host acknowledge/dismiss per-row; raiser lowers own | DONE | `us2-hand-raise-queue.spec.ts` · **INV-FIFO**, **INV-ONE-LIVE-RAISE** (409 `HAND_ALREADY_RAISED`), **INV-SELF-LOWER**, **INV-PER-ROW-CAS**, **INV-NOT-RAISED** (409 `HAND_NOT_RAISED`), **INV-STAFF-ONLY-QUEUE** |
| FR-005 | Abuse report append-only + tenant-isolated; staff list/review; review-state changes append-only; the report row never mutated/deleted | DONE | `us3-abuse-report.spec.ts` · **INV-APPEND-ONLY** (update/delete reject `/append-only/`), **INV-STAFF-REVIEW** (event seq `OPEN→REVIEWING→RESOLVED`), **INV-TENANT-ISOLATION** (404), "a report may be filed WITHOUT a reported subject" |
| FR-006 | Every transition audited with a PII-free payload — never the abuse note, never message content | DONE | `us3-abuse-report.spec.ts` · **INV-NOTE-NEVER-AUDITED**; `moderation-audit-catalog.spec.ts` · **INV-NO-NOTE-IN-BUILDERS** + catalog completeness |
| FR-007 | Server-authoritative; commits (with audit + realtime delta) WITHOUT a live SFU; SFU mute/disconnect best-effort behind a port | DONE | `us1-force-mute-eject.spec.ts` (mock `MODERATION_MEDIA_PORT` records `forceMutes`/`forceDisconnects`; control plane commits with no live SFU) |

## Success Criteria — shipped status + proving test

| SC | Criterion | Status | Proving test (file · invariant) |
| --- | --- | --- | --- |
| SC-001 | A non-host participant can never mute/eject another (default-deny + audit) | DONE | `us1-force-mute-eject.spec.ts` · **INV-DEFAULT-DENY** |
| SC-002 | An ejected participant cannot rejoin a locked room (end-to-end) | DONE | `us1-force-mute-eject.spec.ts` · **INV-EJECTED-CANNOT-REJOIN-LOCKED** (409 `ROOM_LOCKED`) |
| SC-003 | A host-muted participant cannot self-unmute (409) | DONE | `us1-force-mute-eject.spec.ts` · **INV-FORCE-MUTE-STICKY** (409 `FORCE_MUTED`) |
| SC-004 | Abuse reports cannot be updated or deleted (append-only trigger) and are invisible cross-tenant | DONE | `us3-abuse-report.spec.ts` · **INV-APPEND-ONLY** + **INV-TENANT-ISOLATION** |
| SC-005 | The full slice is gate-green with NO live SFU | DONE | All 027 suites pass under the mock `MODERATION_MEDIA_PORT`; `pnpm gate` green (no live LiveKit binding) |

## Constitution gates (binding articles)

- [x] **Tenant scoping (Art. VII):** every owned row carries `organizationId`; `@Public` paths scope by the token org claim, staff path via `TenantPrismaService` (cross-org → 404). Backstopped by `apps/api/test/tenant-isolation-matrix.spec.ts`.
- [x] **Default-deny authorization (Art. VI):** host/assistant-only moderation; `session:moderate` for staff review (Owner/Admin org-wide, Host own-scope); proven by INV-DEFAULT-DENY(-STAFF).
- [x] **Audit every trust-relevant change (Art. XIV):** 12 `moderation.*` actions in `MODERATION_ACTIONS`, each in `AuditRecorder.KNOWN_ACTIONS`; proven by `moderation-audit-catalog.spec.ts`.
- [x] **Append-only evidence (Art. IX/XIV):** `abuse_report`, `abuse_report_event`, `hand_raise_event` carry the 009 `audit_append_only()` trigger; `hand_raise_request` intentionally mutable.
- [x] **PII-free audit (Art. XIV):** the abuse `note` is omitted structurally from every typed builder; proven by INV-NO-NOTE-IN-BUILDERS.
- [x] **Server-authoritative + idempotent (Art. X/XII):** the control plane commits without a live SFU; force-mute/unmute/eject are idempotent; one-live-raise via the partial unique index (P2002 → 409).

## Notes

- The "host-delegated assistant" is modeled as an ACTIVE `ASSISTANT` `Membership` (the media plane has no first-class assistant token). The integration tests prove host-can / non-host-guest-cannot; the membership branch is the forward seam for a delegated assistant (research R4).
- `session:moderate` was reserved-but-ungranted before 027; it was granted to {OWNER, ADMIN, HOST} and added to `MUTATING_PERMISSIONS` (NOT `PRIVILEGED`). `packages/shared/src/rbac.test.ts` `EXPECTED_MATRIX` + the Session-permissions block were updated and the shared suite is green.
- Out-of-scope follow-ups (not shipped, flagged in spec.md): live LiveKit mute/`removeParticipant` wiring; auto-lower-stale-hands / auto-expire-open-reports sweepers; automated abuse classification; a participant-facing report-status UI.
