# Feature Specification: Meeting Creation & Scheduling

**Feature Branch**: `002-meetings-scheduling`

**Created**: 2026-06-11

**Status**: Draft

**Input**: User description: "Build meeting creation and scheduling for VideoMeet so practitioners can run instant or scheduled sessions and clients can join effortlessly. Instant meeting creation (start now); scheduled meetings with start time, duration, and timezone-aware display; recurring meetings with single-occurrence or whole-series edit/cancel; distinct host vs participant join links (participant links low-friction, no account); meeting templates by vertical (feature 011); calendar export at MVP, two-way sync later; reminder notifications by email with delivery handled by feature 016 — this feature defines the schedule and triggers."

## Overview

This feature lets practitioners create meetings — instantly, scheduled for later, or as a recurring series — and lets the people they serve join those meetings from a link with minimal friction. It builds directly on the identities, organizations, roles, and guest-attribution foundation defined in feature 001, and it is the precondition for the lobby (003), the in-call experience (004), recordings (008), files (010), and the niche templates (011) that compose on top of it.

A meeting in VideoMeet is more than a calendar entry: it is the server-authoritative source of truth for *when* a session happens, *who* may join and with what privileges, *which link* each person uses, and *which reminders* must fire and when. Because the product serves regulated workflows (therapy, law, education, fitness/coaching), every meaningful change to a meeting — creating it, rescheduling it, cancelling it, issuing or revoking a join link — must be recorded in the organization's audit trail, and time-related behavior must be correct across timezones and daylight-saving transitions for every attendee.

This specification defines the *behavior* of meetings and scheduling. It does not define the in-call media experience (feature 004), how arrivals are admitted (feature 003), how reminders are *delivered* (feature 016), or what each vertical template contains (feature 011) — those are referenced as seams, not built here.

### Scope

- **Instant meetings** — a permitted member starts a session immediately ("start now") and obtains the host and participant join links right away.
- **Scheduled meetings** — a meeting with a defined start time, a duration, and a timezone, displayed in each attendee's own local time, joinable within a defined window around its start.
- **Recurring meetings** — a series defined by a recurrence rule (e.g., weekly on Tuesdays), expanded into individual occurrences, where a single occurrence can be edited, rescheduled, skipped, or cancelled independently of the rest, and the series can be edited or cancelled as a whole (affecting future occurrences only).
- **Distinct join links by role** — every meeting yields at least one host link (carries host privileges) and a participant link (low-friction, no account required, never grants host controls); links are time-scoped to the meeting/occurrence and can be revoked.
- **Meeting templates by vertical** — a meeting may be created from a vertical template that preconfigures its defaults (admission policy, recording default, layout/mode, reminder flow, required steps). This feature *applies and records* the chosen template's defaults at creation; the template catalog and enforcement of template-required steps are owned by feature 011 (referenced via a port).
- **Calendar export** — a downloadable calendar invite (iCalendar/.ics) for any scheduled or recurring meeting so attendees can add it to their own calendar.
- **Reminder scheduling** — this feature owns the *truth* of which reminders a meeting has and when each must fire (server-authoritative), and emits a reminder-due signal at the right time; the actual sending of the reminder (email now, SMS later) is owned by feature 016.
- **Role-gated scheduling, including delegation** — only permitted roles may create/schedule meetings; an Assistant may schedule on behalf of a Host/Practitioner when granted, and the meeting is attributed to its host while the scheduling action is attributed to the actor.

### Out of Scope

- **The in-call / media experience** — audio, video, layout switching, reconnect (feature 004). This feature decides *that* a meeting exists and *who may enter*; it does not run the call.
- **The lobby / waiting room / admission decisions** — feature 003. This feature defines the meeting's admission *policy* value (a default carried from a template or set at creation) and the join links; the act of holding and admitting arrivals belongs to 003.
- **Reminder delivery mechanics** — composing and sending the email/SMS, retries, delivery receipts (feature 016). This feature defines the reminder schedule and fires the due signal only.
- **Two-way calendar synchronization** — reading/writing attendees' Google/Microsoft/Apple calendars (V2). Only one-way export (.ics download) is in scope now; a synchronization seam is reserved (see Clarifications C7 / Assumptions).
- **The template catalog, the vertical-specific configuration contents, and enforcement of template-required steps** — feature 011. This feature only *references* a template and applies/records the defaults it resolves to.
- **Recording, files, chat, breakouts** — features 008, 010, 006, 007. A template may set their defaults; the behavior lives in those features.
- **Plan/tier limit definitions and billing** — feature 015 owns plan tiers. This feature *enforces* whatever per-tier limits it is told apply (duration cap, concurrent-meeting cap) via a plan-limits seam, and behaves safely when no limits are configured (see Clarifications C4).
- **Notifications other than reminders** (e.g., "you were invited", cancellation notices) — orchestration is feature 016; this feature emits the underlying events.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Practitioner schedules a recurring weekly client session (Priority: P1)

A practitioner creates a recurring weekly session for the same client — for example, every Tuesday at 4:00 PM in their own timezone, for 50 minutes, repeating until a chosen end date. The system creates the series, materializes its upcoming occurrences, and produces the host and participant join links. Each occurrence shows the correct local time to the client and the practitioner, even across a daylight-saving change. Later the practitioner moves one week's session to Wednesday without disturbing the rest, and at some point ends the series.

**Why this priority**: Recurring practitioner↔client sessions are the central workflow of the MVP vertical (tele-therapy) and the primary reason scheduling exists; the whole feature is anchored on getting recurrence, timezones, and per-occurrence edits right. Note: instant + scheduled creation (User Story 2) is the strict MVP build prerequisite and is implemented before recurrence per the tasks note — recurrence is the headline value but composes on top of the simpler path.

**Independent Test**: Can be fully tested by signing in as a Host/Practitioner, creating a weekly recurring meeting with an end-by-date, verifying the expected set of occurrences exists with correct UTC instants and per-attendee local-time display (including one occurrence straddling a DST boundary), editing a single occurrence, then cancelling the series and confirming only future occurrences are affected.

**Acceptance Scenarios**:

1. **Given** a Host/Practitioner, **When** they create a meeting that recurs weekly on Tuesdays at 16:00 in timezone `Asia/Kolkata` for 50 minutes, ending after 8 occurrences, **Then** exactly 8 occurrences are created on consecutive Tuesdays, each storing an absolute start instant plus the meeting's timezone, and the creation is recorded in the audit trail.
2. **Given** a recurring series spanning a daylight-saving transition in the attendee's timezone, **When** an attendee in a DST-observing timezone views the occurrences, **Then** each occurrence displays at the intended wall-clock local time (e.g., always "4:00 PM" for the host's zone), and the absolute instant shifts by the offset change as expected — no occurrence drifts by an hour.
3. **Given** an existing recurring series, **When** the host edits a single occurrence (e.g., moves next Tuesday's session to Wednesday 17:00), **Then** only that occurrence changes; all other occurrences keep their original times, the edited occurrence is marked as an exception/override, and the edit is recorded.
4. **Given** an existing recurring series, **When** the host edits the series (e.g., changes the weekly time to 15:00), **Then** future not-yet-started occurrences adopt the new time, already-occurred and in-progress occurrences are unchanged, any previously made single-occurrence overrides are preserved unless explicitly reset, and the change is recorded.
5. **Given** an existing recurring series, **When** the host cancels the whole series, **Then** all future occurrences are cancelled, their join links are invalidated, past occurrences remain as historical records, and the cancellation is recorded.
6. **Given** a recurring series, **When** the host deletes/skips a single occurrence, **Then** that date is removed from the series as an exception, the rest of the series is intact, and the skip is recorded.

---

### User Story 2 - Practitioner creates an instant or scheduled meeting (Priority: P1)

A practitioner either starts a meeting immediately ("start now") and gets a link to share, or schedules a one-off meeting for a future date/time with a duration and timezone. Instant meetings are joinable at once; scheduled meetings are joinable within their defined join window.

**Why this priority**: Instant and simple scheduled meetings are the minimum viable capability — a practitioner must be able to meet a client today without recurrence. This is the foundational slice every other story builds on and is implemented first.

**Independent Test**: Can be fully tested by creating an instant meeting and confirming it is immediately active with valid host/participant links, and by creating a scheduled meeting and confirming it is not joinable before its join window opens and becomes joinable within the window.

**Acceptance Scenarios**:

1. **Given** a permitted member, **When** they create an instant meeting, **Then** the meeting is created in an active/started state, host and participant join links are issued immediately, and the creation is recorded.
2. **Given** a permitted member, **When** they schedule a meeting for a future start time with a duration and a timezone, **Then** the meeting is created in a scheduled state with those values stored as an absolute instant plus timezone, and the creation is recorded.
3. **Given** a scheduled meeting whose join window has not yet opened, **When** someone opens a valid join link, **Then** they are shown a clear "not yet started / starts at <their local time>" state and are not admitted to the session.
4. **Given** a scheduled meeting within its join window, **When** a valid link is opened, **Then** the join proceeds to the next step (admission/lobby in feature 003) for participants, or to host controls for the host.
5. **Given** a scheduled meeting, **When** an attendee views it, **Then** its start time is shown in the attendee's own local timezone with the timezone clearly indicated, regardless of where the meeting was created.
6. **Given** a scheduled meeting that has ended (its end time plus any grace has passed), **When** a link is opened, **Then** entry is refused with a clear "meeting ended" explanation.

---

### User Story 3 - Participant joins from a simple link without an account (Priority: P1)

A participant/client receives a participant join link, opens it, and proceeds toward the session with no account, no password, and no app install required — entering only a display name (plus any compliance steps other features require). The link works only for the meeting (or occurrence) it was issued for, only while valid, and never confers host controls.

**Why this priority**: Low-friction joining is a constitutional product principle (Article III) and a core promise of the product; a scheduling feature that produced links requiring accounts would defeat its own purpose.

**Independent Test**: Can be fully tested by issuing a participant link for a meeting, opening it as an unauthenticated person, confirming only a display name is requested and that the resulting identity carries no host capabilities, and confirming the same link rejects use for any other meeting and after revocation/expiry.

**Acceptance Scenarios**:

1. **Given** a valid participant join link for a meeting, **When** an unauthenticated person opens it during the join window, **Then** they are asked only for a display name (and any required compliance steps owned by other features) and are never required to create an account, set a password, or verify an email.
2. **Given** a participant join link, **When** it is opened, **Then** the resulting participant identity has participant scope only and cannot perform any host action (start/stop, admit, lock, change layout, manage the meeting).
3. **Given** a host join link, **When** it is opened by its intended holder, **Then** the holder is granted host privileges for that meeting.
4. **Given** a join link scoped to meeting A (or occurrence A1), **When** it is used to attempt entry to a different meeting or occurrence, **Then** entry is refused.
5. **Given** a participant join link, **When** it has expired or been revoked, **Then** opening it shows a clear "link no longer valid" explanation and does not admit the person or create a usable identity.
6. **Given** a recurring series with per-occurrence links, **When** a participant uses the link for occurrence A1, **Then** it admits them only to occurrence A1 and not to A2 or any other occurrence (see Clarifications C2 for the per-occurrence vs series link rule).

---

### User Story 4 - Cancelling or rescheduling invalidates links and is audited (Priority: P2)

When a host or admin cancels a meeting (or a single occurrence), every join link for it stops working immediately, attendees who open a stale link see a clear cancellation message, and the cancellation is recorded with actor, target, and timestamp. Rescheduling similarly preserves a clean trail and keeps each attendee's local-time display correct.

**Why this priority**: Cancelled meetings whose links still admit people are a safety and compliance failure for regulated workflows; this guarantees the security-by-default and audit principles, but depends on creation (P1) existing first.

**Independent Test**: Can be fully tested by creating a meeting, capturing its links, cancelling it, and confirming the links are rejected and the cancellation appears in the audit trail with correct fields; and by rescheduling a meeting and confirming the new time displays correctly per attendee and the change is recorded.

**Acceptance Scenarios**:

1. **Given** a scheduled meeting with issued links, **When** the host or an admin cancels it, **Then** all of its join links are invalidated immediately, the meeting moves to a cancelled state, and the cancellation (actor, meeting/occurrence, timestamp) is recorded.
2. **Given** a cancelled meeting, **When** someone opens a previously valid link, **Then** they see a clear "this meeting was cancelled" message and are not admitted.
3. **Given** a scheduled meeting, **When** the host reschedules it to a new time, **Then** the meeting reflects the new absolute instant, each attendee sees the new time in their own local timezone, existing links remain valid for the rescheduled meeting unless explicitly revoked, and the reschedule (old value → new value) is recorded.
4. **Given** any create/reschedule/cancel/link-revocation action, **When** it completes, **Then** an audit event is emitted with actor, target, before/after where applicable, timestamp, and a correlation identifier.
5. **Given** an attempt to act on a meeting in an incompatible state (e.g., editing or rescheduling a meeting that is already cancelled or already ended), **When** the action is attempted, **Then** it is rejected with a clear "invalid state" explanation and no change is made.

---

### User Story 5 - Admin preconfigures meetings via vertical templates (Priority: P2)

An Admin's team uses vertical templates so that creating a meeting from a template applies the right defaults in one action — admission policy, recording default, layout/mode, reminder flow, and any vertical-specific required steps. A meeting created from a template inherits and records those defaults.

**Why this priority**: Niche-aware defaults are the product's differentiator (Article II), but the scheduling core must exist before templates can preconfigure it; the template catalog itself is feature 011, so this story covers only how scheduling *consumes* a template.

**Independent Test**: Can be fully tested by creating a meeting that references a (stub) template and verifying the meeting records the template reference and the resolved default values, and that a meeting created without a template uses the organization's plain defaults.

**Acceptance Scenarios**:

1. **Given** an available vertical template, **When** a permitted member creates a meeting from it, **Then** the meeting inherits the template's preconfigured defaults (admission policy, recording default, layout/mode, reminder flow) in a single creation action, and the template reference plus the resolved values are recorded on the meeting.
2. **Given** a meeting created from a template, **When** it is later inspected, **Then** it is traceable to the template it was created from and to the specific default values applied at creation time (so later template edits do not silently rewrite history).
3. **Given** a meeting created without any template, **When** it is created, **Then** it uses the organization's plain defaults and is clearly not associated with any template.
4. **Given** a template that declares required steps (e.g., consent, identity check — owned by features 011/012), **When** a meeting is created from it, **Then** the meeting records that those steps are required so the owning features can enforce them at the right lifecycle point; this feature does not itself skip or bypass a declared required step (see Clarifications C8).

---

### User Story 6 - Attendees export the meeting to their own calendar (Priority: P3)

An attendee (or the host on their behalf) downloads a calendar invite for a scheduled or recurring meeting and adds it to their personal calendar, with the correct time, duration, recurrence, and a join link, shown correctly in their calendar's timezone.

**Why this priority**: Calendar export materially reduces no-shows and is expected of a professional product, but the meeting is fully usable without it; it is a convenience layered on the core.

**Independent Test**: Can be fully tested by generating a calendar invite for a scheduled meeting and for a recurring series and confirming the produced invite carries the correct start, duration, timezone, recurrence description, and a join link, and that it imports cleanly into a standard calendar application.

**Acceptance Scenarios**:

1. **Given** a scheduled meeting, **When** an attendee requests a calendar invite, **Then** a standards-compliant downloadable calendar file is produced carrying the title, start instant, duration, timezone, and a join link appropriate to that attendee's role.
2. **Given** a recurring series, **When** a calendar invite is requested, **Then** the produced file represents the recurrence (so the attendee's calendar shows the series), including any single-occurrence exceptions/overrides.
3. **Given** a cancelled meeting, **When** a calendar invite is requested, **Then** either no invite is produced or the invite represents the meeting as cancelled — a cancelled meeting never exports as an active event.
4. **Given** an attendee in a different timezone from the meeting's, **When** they import the invite, **Then** their calendar shows the event at their own local time.

---

### User Story 7 - Reminder schedule is server-authoritative and fires on time (Priority: P3)

For a scheduled or recurring meeting, the system holds the truth of which reminders exist (e.g., 24 hours and 10 minutes before each occurrence) and fires a reminder-due signal at the correct moment for the actual delivery system (feature 016) to send. Reminder timing is computed and fired server-side; clients never decide when a reminder fires.

**Why this priority**: Server-authoritative scheduling is a constitutional mandate (Article X) and reminders cut no-shows, but the reminder *schedule* is meaningless until meetings (P1) exist, and *delivery* is a separate feature — so this story covers only the scheduling/firing seam.

**Independent Test**: Can be fully tested by scheduling a meeting with reminders, advancing the server clock (test harness) to each reminder's due time, and confirming exactly one reminder-due signal is emitted per reminder per occurrence — and that cancelling the meeting cancels its pending reminders.

**Acceptance Scenarios**:

1. **Given** a scheduled meeting with reminders configured (e.g., 24h and 10m before), **When** each reminder's due time arrives, **Then** a single reminder-due signal is emitted for that reminder/occurrence carrying enough context for delivery (meeting, occurrence, recipients scope, channel intent), and the firing is recorded.
2. **Given** a reminder that has already fired, **When** the same due time is reprocessed (retry, restart, duplicate tick), **Then** no duplicate reminder-due signal is emitted (idempotent firing).
3. **Given** a meeting that is cancelled or rescheduled before a reminder fires, **When** cancellation/reschedule takes effect, **Then** the pending reminders are cancelled or recomputed accordingly so no reminder fires for a cancelled occurrence and reminders for a rescheduled occurrence fire relative to the new time.
4. **Given** a recurring series, **When** reminders are configured at the series level, **Then** each materialized occurrence gets its own reminder schedule relative to that occurrence's start.
5. **Given** a reminder due time that was missed because the system was unavailable, **When** the system recovers, **Then** the missed reminder is detected and handled per policy (fired late with a staleness marker, or skipped if past the occurrence) rather than silently lost (see Clarifications C9).

---

### User Story 8 - Assistant schedules on behalf of a practitioner (Priority: P3)

An Assistant who supports a practitioner schedules meetings on that practitioner's behalf when granted the delegation. The meeting is attributed to the practitioner as host, while the scheduling action itself is attributed to the Assistant in the audit trail.

**Why this priority**: Delegated scheduling reflects how real practices operate (a coordinator books for a clinician), but it is an enhancement over self-scheduling and depends on the core plus role gating; it is explicitly on the clarify focus list.

**Independent Test**: Can be fully tested by granting an Assistant delegation for a specific host, having the Assistant create a meeting for that host, and confirming the meeting's host is the practitioner while the audit event names the Assistant as actor — and that an Assistant without delegation is denied.

**Acceptance Scenarios**:

1. **Given** an Assistant granted delegation to schedule for a specific Host/Practitioner, **When** they create a meeting for that host, **Then** the meeting is created with that host as its host, the Assistant is recorded as the acting scheduler, and the action succeeds.
2. **Given** an Assistant without delegation for a host, **When** they attempt to schedule a meeting for that host, **Then** the action is denied with a clear "not permitted" explanation and the denial is recorded.
3. **Given** an Assistant with delegation, **When** they edit or cancel a meeting they scheduled for the host, **Then** the action is permitted within the delegation scope and recorded with the Assistant as actor.
4. **Given** a Participant/Client or an Auditor, **When** they attempt to create, edit, or cancel any meeting, **Then** the action is denied (Participants cannot schedule; Auditors are strictly read-only) and any write attempt by an Auditor is recorded.

---

### Edge Cases

- **Zero-duration or negative duration**: a meeting must have a positive duration; a non-positive duration is rejected at creation/edit with a clear reason.
- **Start time in the past for a scheduled meeting**: scheduling a meeting whose start is already in the past is rejected (use "start now" instead); editing an occurrence to a past time is likewise rejected.
- **Recurrence with no occurrences**: a recurrence rule that yields zero occurrences (e.g., end date before the first occurrence) is rejected with a clear reason.
- **Unbounded recurrence**: a recurrence with neither an end date nor a count is bounded by a system materialization horizon (a rolling window of upcoming occurrences) so the series never expands infinitely; occurrences beyond the horizon are materialized as time advances (see Clarifications C1).
- **DST "spring-forward" gap**: an occurrence whose local wall-clock time falls in a non-existent hour (clocks jump forward) is resolved by a defined rule (shift forward to the next valid instant) and the resolution is consistent and documented (see Clarifications C3).
- **DST "fall-back" overlap**: an occurrence whose local time occurs twice (clocks fall back) resolves to a defined single instant (the earlier offset) consistently.
- **Editing an occurrence that has already started or ended**: rejected; only not-yet-started occurrences can be rescheduled. Cancelling an in-progress meeting is allowed (ends it) but is distinct from rescheduling.
- **Overlapping meetings for the same host**: permitted but flagged — a host may double-book; the system surfaces a non-blocking conflict warning (the host may proceed). Hard prevention is out of scope (see Clarifications C5).
- **Concurrent-meeting / duration limits per plan tier**: when a plan limit applies and is exceeded (e.g., too many simultaneous active meetings, or a duration beyond the tier cap), creation/start is refused with a clear plan-limit reason; when no limit is configured, creation proceeds (see Clarifications C4).
- **Link issued for an occurrence that is later removed**: if a single occurrence is skipped/cancelled, links scoped to it are invalidated even though the rest of the series and its links remain valid.
- **Series edit after some occurrences were individually overridden**: a series edit updates future non-overridden occurrences; previously overridden occurrences keep their overrides unless the host explicitly chooses to reset overrides to the series default.
- **Rescheduling across a DST boundary**: when a meeting is moved to a date on the other side of a DST change, each attendee's displayed local time and the absolute instant remain consistent with the stored timezone.
- **Cancellation of a meeting that has already ended**: a no-op or rejected with "already ended"; never silently re-opens or alters historical records.
- **Two delegated schedulers acting on the same meeting at once**: last write wins for the field changed, both actions appear in the audit trail with their actors, and no merged/silent state results.
- **Reminder configured for a time already in the past relative to "now"** (e.g., scheduling a meeting 5 minutes out with a 24-hour reminder): the already-past reminder is skipped (not fired retroactively); future reminders for that meeting still fire.
- **Host membership revoked (feature 001) while meetings exist**: the host's meetings are not silently deleted; per the admission and ownership rules, future occurrences require reassignment or are cancelled per organization policy, and any such action is audited (the concrete reassignment surface is part of the admin console, feature 014 — this feature ensures meetings are not orphaned silently).

## Requirements *(mandatory)*

### Functional Requirements

**Meeting Creation & Types**

- **FR-001**: System MUST allow a permitted member (per the role gating in FR-026) to create an instant meeting that becomes active immediately and yields host and participant join links at creation time.
- **FR-002**: System MUST allow a permitted member to create a scheduled meeting with a start time, a positive duration, and an IANA timezone; the meeting MUST store the start as an absolute instant together with its timezone, never as a local-only time.
- **FR-003**: System MUST allow a permitted member to create a recurring meeting defined by a recurrence rule and MUST expand that rule into individually addressable occurrences.
- **FR-004**: System MUST reject creation or edit of any meeting with a non-positive duration, a scheduled start in the past, or (for recurring) a recurrence rule that yields zero occurrences, each with a clear, specific reason.
- **FR-005**: System MUST assign each meeting a host (the practitioner who owns it) and record the actor who performed the creation, which may differ from the host when scheduling is delegated (FR-027).
- **FR-006**: System MUST associate every meeting with exactly one organization and MUST never allow a meeting, its occurrences, its links, or its schedule to be visible or actionable across organizations.

**Timezones & Display**

- **FR-007**: System MUST display every meeting's start (and each occurrence's start) to each attendee in that attendee's own local timezone, with the timezone clearly indicated, regardless of the timezone in which the meeting was created.
- **FR-008**: System MUST preserve the intended wall-clock local time of recurring occurrences across daylight-saving transitions in the meeting's timezone (an occurrence defined as "16:00 local weekly" stays at 16:00 local across DST), adjusting the absolute instant accordingly.
- **FR-009**: System MUST resolve non-existent local times (spring-forward gap) and ambiguous local times (fall-back overlap) by a single, consistent, documented rule (gap → next valid instant; overlap → earlier offset) so occurrence instants are deterministic.
- **FR-010**: The organization's default timezone provides the default for new meetings; the host (or delegated scheduler) MAY set a different timezone per meeting; the source-of-truth timezone for computing occurrences and reminders is the meeting's stored timezone, while *display* is always converted to each attendee's local timezone (see Clarifications C3).

**Recurrence & Occurrences**

- **FR-011**: System MUST support recurrence rules covering at least daily, weekly (including specific weekdays), and monthly patterns, with an interval (every N units), and termination by an end date or an occurrence count.
- **FR-012**: System MUST materialize occurrences for a recurring series and MUST bound unbounded recurrences by a rolling materialization horizon, extending materialization as time advances so the series neither expands infinitely nor runs out of upcoming occurrences.
- **FR-013**: System MUST allow editing or rescheduling a single occurrence such that only that occurrence changes (recorded as an exception/override) and all other occurrences are unaffected.
- **FR-014**: System MUST allow skipping/removing a single occurrence as an exception without affecting the rest of the series.
- **FR-015**: System MUST allow editing the series such that future, not-yet-started, non-overridden occurrences adopt the change, while already-started/ended occurrences and previously made single-occurrence overrides are preserved unless the actor explicitly resets overrides.
- **FR-016**: System MUST allow cancelling a single occurrence or the whole series; cancelling the series cancels all future occurrences while retaining past occurrences as historical records.

**Join Links & Access**

- **FR-017**: System MUST issue, for every meeting, at least one host join link that confers host privileges and at least one participant join link that is low-friction (usable without an account, password, or email verification) and that MUST NOT confer any host control.
- **FR-018**: Join links MUST be scoped so they admit only to the specific meeting (and, for per-occurrence links in a recurring series, the specific occurrence) they were issued for; using a link for any other meeting/occurrence MUST be refused.
- **FR-019**: Join links MUST be time-bounded to a defined validity window around the meeting/occurrence and MUST be revocable; an expired or revoked link MUST refuse entry with a clear explanation and MUST NOT create a usable identity.
- **FR-020**: System MUST enforce a join window for scheduled meetings: before the window opens, a valid link shows a "not yet started" state and does not admit; after the meeting ends (plus any grace), a link refuses entry with a "meeting ended" state. (Defaults: window opens 15 minutes before start; entry allowed until scheduled end plus 15 minutes — see Clarifications C6.)
- **FR-021**: For recurring series, the system MUST use per-occurrence-scoped join links by default so that a link admits only to its occurrence; removing/cancelling an occurrence MUST invalidate that occurrence's links while leaving the rest of the series' links valid (see Clarifications C2).
- **FR-022**: Participant join MUST require only a claimed display name (plus any compliance steps owned by other features) and MUST resolve to an attributable participant/guest identity consistent with the guest-identity model of feature 001; host join MUST grant host privileges for that meeting only.
- **FR-023**: Cancelling a meeting or occurrence MUST immediately invalidate all of its join links; rescheduling MUST keep links valid for the rescheduled meeting unless they are explicitly revoked.

**Lifecycle, State & Audit**

- **FR-024**: System MUST model meeting state with explicit, valid transitions (e.g., scheduled → started → ended, scheduled → cancelled, started → ended/cancelled) and MUST reject any action that requires an incompatible state (e.g., editing a cancelled meeting, rescheduling an ended meeting) with a clear "invalid state" outcome and no change.
- **FR-025**: System MUST emit an audit event for every trust-relevant change — meeting create, edit, reschedule, single-occurrence edit/skip, series edit, cancel (occurrence and series), join-link issuance and revocation, and reminder firing — each carrying actor, target (meeting/occurrence/link), before/after values where applicable, timestamp, and a correlation identifier, through the organization's tamper-evident audit interface (backbone owned by feature 009; until it lands, events are captured through the same recording interface so none is lost).

**Roles, Gating & Delegation**

- **FR-026**: System MUST gate meeting creation/editing/cancellation by role: Owner and Admin MAY create/edit/cancel meetings org-wide (subject to visibility rules); Host/Practitioner MAY create/edit/cancel their own meetings; Assistant MAY do so only within an explicit delegation (FR-027); Participant/Client MAY NOT create or manage meetings; Read-only Auditor MAY NOT perform any write and any write attempt MUST be denied and recorded. Anything not explicitly permitted is denied (default-deny).
- **FR-027**: System MUST support delegated scheduling whereby an Assistant granted delegation for a specific Host/Practitioner can create/edit/cancel meetings on that host's behalf; the meeting's host MUST be the practitioner while the audit event MUST attribute the action to the Assistant; an Assistant without delegation MUST be denied. The delegation requirement MUST be enforced as an authorization check on the action (the Assistant role is permitted to reach the create/edit/cancel surfaces, and the live-delegation requirement gates the specific action against the target host) — denial for a missing delegation is distinct from denial for an unpermitted role, and both MUST be recorded. (Implementation note recorded in Clarifications C5 / research R5: because the role-permission guard is role-only, the Assistant role holds the meeting write permissions and the delegation requirement is enforced at the data-access/service layer, mirroring the Host own-scope pattern.)
- **FR-028**: System MUST scope visibility so that a Host/Practitioner sees only their own meetings and occurrences, an Assistant sees meetings they are assigned to/scheduled, Admins and Owners see org-wide meeting metadata, and Auditors have read-only visibility per their audit entitlement — consistent with the feature-001 permission model.

**Templates (composition seam — owned by feature 011)**

- **FR-029**: System MUST allow a meeting to be created from a referenced vertical template such that the template's resolved defaults (admission policy, recording default, layout/mode, reminder flow, required-steps declaration) are applied to the meeting in a single creation action and recorded on the meeting.
- **FR-030**: A meeting created from a template MUST record both the template reference and the concrete default values applied at creation time, so that subsequent edits to the template do not retroactively alter existing meetings.
- **FR-031**: System MUST NOT silently skip or bypass a required step declared by a template; it records the requirement so the owning feature (011/012/013) enforces it at the correct lifecycle point. A meeting created without a template MUST use the organization's plain defaults and be clearly unassociated with any template.

**Calendar Export**

- **FR-032**: System MUST produce, on request, a standards-compliant downloadable calendar invite (iCalendar/.ics) for a scheduled meeting carrying title, start instant, duration, timezone, and a role-appropriate join link.
- **FR-033**: For a recurring series, the calendar invite MUST represent the recurrence (so an attendee's calendar shows the series) and MUST reflect single-occurrence exceptions/overrides; a cancelled meeting MUST NOT export as an active event.
- **FR-034**: Calendar export MUST be one-way at this stage; the system MUST be designed so a future two-way calendar synchronization capability can attach without reshaping the meeting model (see Assumptions; two-way sync is V2 and out of scope here).

**Reminder Scheduling (firing seam — delivery owned by feature 016)**

- **FR-035**: System MUST own the reminder schedule for each meeting/occurrence — which reminders exist and the exact due time of each — computed server-side from the meeting's stored start and timezone; clients MUST NOT determine reminder timing.
- **FR-036**: System MUST emit exactly one reminder-due signal per reminder per occurrence at its due time, carrying enough context (meeting, occurrence, recipient scope, channel intent) for the delivery feature (016) to send it; firing MUST be idempotent so retries, restarts, or duplicate ticks never produce duplicate signals.
- **FR-037**: System MUST recompute or cancel pending reminders when a meeting/occurrence is rescheduled or cancelled, so no reminder fires for a cancelled occurrence and reminders for a rescheduled occurrence fire relative to the new start; reminders whose due time is already past at configuration are skipped, not fired retroactively.
- **FR-038**: System MUST detect a missed reminder tick (e.g., due to downtime) and handle it per a defined policy rather than losing it silently — firing late with a staleness marker if the occurrence is still upcoming, or skipping if the occurrence has passed — and MUST treat a missed scheduling tick as an operational incident (per Article X). This feature emits the signal only; composing and sending the reminder is feature 016.

**Plan Limits (enforcement seam — limits defined by feature 015)**

- **FR-039**: System MUST enforce any per-plan-tier limits it is configured with — at minimum a maximum meeting duration and a maximum number of concurrently active meetings per organization — refusing creation/start that would exceed a configured limit with a clear plan-limit reason; when no limit is configured, creation/start MUST proceed. The numeric limit values are owned by feature 015.

### Key Entities

- **Meeting**: a session definition owned by one organization — type (instant | scheduled | recurring), host, creating actor, title, timezone, status (scheduled | started | ended | cancelled), and references to any template applied and the recurrence rule (if recurring). The unit of audit and access control.
- **Recurrence Rule**: the pattern that generates occurrences — frequency (daily/weekly/monthly), interval, specific weekdays (where applicable), and termination (end date or count). Belongs to a recurring meeting.
- **Meeting Occurrence**: a single materialized instance of a meeting — absolute start instant, duration, status, and an optional override marker indicating it diverges from the series (rescheduled, skipped, or cancelled independently). For non-recurring meetings, the meeting and its single occurrence may coincide conceptually.
- **Join Link**: a role-scoped (host | participant), time-bounded, revocable means of joining a specific meeting or occurrence — its scope (meeting/occurrence + role), validity window, and revocation state. Participant links require no account; the attributable identity follows feature 001's guest-identity model.
- **Meeting Template (reference)**: a pointer to a vertical template (owned by feature 011) plus the concrete default values resolved and applied to a meeting at creation time, retained so later template edits do not rewrite history.
- **Reminder Schedule Entry**: a single reminder for a meeting/occurrence — its offset/due time, recipient scope, channel intent, and firing state (pending | fired | cancelled | skipped). The server-authoritative truth of when a reminder must fire; delivery is feature 016.
- **Meeting Lifecycle Event**: the audit record of any trust-relevant meeting change (create/edit/reschedule/cancel/skip/link-issue/link-revoke/reminder-fire) — actor, target, before/after where applicable, timestamp, correlation identifier.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A practitioner can create an instant meeting and obtain a shareable participant link in under 30 seconds, and can create a scheduled one-off meeting in under 90 seconds.
- **SC-002**: A practitioner can set up a recurring weekly client series (with an end-by-date) in under 2 minutes, after which the correct set of occurrences exists.
- **SC-003**: 100% of occurrences display at the intended wall-clock local time for the host's timezone across a daylight-saving transition (no occurrence drifts by an hour), and every attendee sees each meeting in their own local timezone (verified by a timezone/DST test suite).
- **SC-004**: Editing a single occurrence changes that occurrence only and leaves 100% of the other occurrences unchanged; editing the series changes only future non-overridden occurrences (verified by single-vs-series edit tests).
- **SC-005**: A participant goes from opening a participant link to the join step with zero account-creation steps in under 30 seconds, and a participant link confers zero host capabilities (verified by a privilege-separation test).
- **SC-006**: 100% of cancellations invalidate every associated join link immediately, and 100% of attempts to use a link from a cancelled meeting are refused with a clear cancellation message.
- **SC-007**: 100% of trust-relevant meeting actions (create, edit, reschedule, single/series cancel, occurrence skip, link issue/revoke, reminder fire) appear in the audit trail with actor, target, before/after where applicable, timestamp, and correlation identifier — no gaps under concurrent operations.
- **SC-008**: Zero cross-organization exposure: no meeting, occurrence, link, schedule, or reminder of one organization is visible or actionable by another, across every list, lookup, export, and join surface (verified by an isolation test suite).
- **SC-009**: Reminder firing is exactly-once per reminder per occurrence: under retries, restarts, and duplicate ticks, no duplicate reminder-due signal is emitted, and a cancelled occurrence fires none (verified by an idempotency test).
- **SC-010**: A calendar invite for a scheduled meeting and for a recurring series imports cleanly into a standard calendar application with correct start, duration, timezone, and recurrence, and a cancelled meeting never exports as an active event.
- **SC-011**: 100% of role-gating rules hold: each role's permitted create/edit/cancel actions succeed, disallowed actions are denied, Auditor write attempts are denied and recorded, and delegated scheduling attributes the host correctly while recording the Assistant as actor (verified by a role/delegation matrix test).
- **SC-012**: When a per-plan limit is configured, 100% of creations/starts that would exceed it are refused with a clear plan-limit reason, and when no limit is configured, creation proceeds (verified by a plan-limit seam test).

## Clarifications

All ambiguities from the feature's clarify focus list were resolved autonomously (overnight autonomous mode) using the product blueprint, the constitution (Articles I, II, III, IV, VI, VII, VIII, IX, X, XII, XIV), and the project's standing decisions (general and feature-specific). Each resolution is recorded here with rationale.

### Session 2026-06-11

- **C1 — Recurrence rule scope**: Recurrence follows a standard recurrence-rule model supporting daily, weekly (with specific weekdays), and monthly patterns, an interval (every N units), and termination by either an end date or an occurrence count. Unbounded recurrences (no end, no count) are permitted but materialized only within a rolling horizon of upcoming occurrences, extended as time advances; a rule that yields zero occurrences is rejected. *Rationale*: feature-specific standing decision ("Recurrence via RRULE … per-occurrence materialization for recurring"); the RFC 5545 recurrence model is the de-facto standard and exports cleanly to calendars (C7). A materialization horizon honors data-minimization (Article IX) and prevents infinite expansion while keeping the next occurrences always ready. *Tech note (for plan, not spec behavior)*: the standing decision names the `rrule` pure-JS library; the spec states only the behavior.
- **C2 — Join-link model (per-participant vs shared; per-occurrence vs series; expiry/revocation)**: Each meeting yields at least one host link and a low-friction participant link. The participant link is a shareable scoped link (not necessarily unique per person) — one link a host can distribute — while the *identity* of each joiner is captured at join time via the feature-001 guest model, so attribution does not require per-person links. For recurring series, links are **per-occurrence-scoped by default**, so a link admits only to its occurrence and cancelling one occurrence invalidates only that occurrence's links. All links are time-bounded to the join window and revocable; cancellation invalidates immediately. *Rationale*: feature-specific standing decision ("join links = signed scoped expiring tokens (reuse the token pattern from 001 guests) with host vs participant scopes, revoked on cancel"); a shareable participant link preserves low-friction joining (Article III) while per-join identity capture preserves attribution (Article XIV); per-occurrence scoping keeps cancellation safety (Article I) precise without nullifying an entire series.
- **C3 — Timezone source of truth & DST**: The meeting stores an absolute start instant plus an IANA timezone (the meeting's timezone, defaulting to the organization's default timezone, overridable per meeting by the scheduler). Occurrence generation and reminder due-times are computed against the meeting's stored timezone; *display* is always converted to each attendee's own local timezone. Recurring occurrences preserve wall-clock local time across DST. Spring-forward gaps resolve to the next valid instant; fall-back overlaps resolve to the earlier offset. *Rationale*: feature-specific standing decision ("store UTC + IANA tz, never local-only"); storing the zone (not just an offset) is required for correct DST behavior; per-attendee display satisfies the acceptance criterion that each attendee sees correct local time; deterministic gap/overlap rules make occurrence instants testable.
- **C4 — Max duration / concurrent-meeting limits per plan tier**: Plan-tier limits (maximum meeting duration, maximum concurrently active meetings per organization) are *defined* by feature 015 (billing) and *enforced* here via a plan-limits seam. When a limit is configured and would be exceeded, creation/start is refused with a clear plan-limit reason; when no limit is configured (e.g., 015 not yet built), creation/start proceeds. *Rationale*: build-order rule — 015 owns plan tiers and is a higher-numbered feature; this feature depends on a port with a safe permissive default rather than inventing limit values, and records the seam (recorded in plan.md "Deferred dependencies" at plan stage). Enforcing configured limits honors Article V (workflow over bloat) without coupling to billing internals.
- **C5 — Who may create/schedule meetings, and for whom (delegation)**: Owner/Admin may manage meetings org-wide; Host/Practitioner manages their own; Assistant manages only within an explicit per-host delegation; Participant/Client cannot schedule; Auditor is strictly read-only. Delegated scheduling attributes the meeting's host to the practitioner and the action to the Assistant. Overlapping/double-booked meetings for one host are permitted but surfaced as a non-blocking conflict warning (no hard prevention). *Rationale*: constitution Article VI (least privilege, separation of duties) and the feature-001 role model; delegation reflects real practice operations (a coordinator books for a clinician) while preserving accurate audit attribution (Article XIV); non-blocking conflict warning avoids over-constraining legitimate back-to-back or parallel-room scheduling. *Implementation note (mechanism, not behavior)*: the feature-001 permission guard is role-only (one required permission per endpoint, no alternative-permission path), so the Assistant role is granted the meeting write permissions (`meeting:create/update/cancel`) and the **live-delegation requirement is enforced at the data-access/service layer** — the same split feature 001 uses for Host "own-scope" (the role holds the permission; the ownership/delegation restriction is a query/service concern, not a guard concern). A non-delegated Assistant attempting to act for a host is denied at the service layer (`DELEGATION_REQUIRED`) and the denial is audited, so default-deny is preserved. See research R5.
- **C6 — Join window defaults**: A scheduled meeting's participant join window opens 15 minutes before the start and entry is allowed until the scheduled end plus a 15-minute grace; instant meetings are joinable immediately upon creation until they end. These defaults are sensible starting values and may later become template- or org-configurable (template config is feature 011). *Rationale*: Article I (security by default) — a bounded join window limits stale-link exposure; 15-minute early/late windows are common, professional defaults that avoid locking out slightly-early or slightly-late clients while keeping the window tight.
- **C7 — Calendar integration scope (export now, sync later)**: One-way calendar export via downloadable iCalendar (.ics) is in scope at MVP, representing single meetings and recurring series (including exceptions). Two-way calendar synchronization (Google/Microsoft/Apple) is explicitly V2 and out of scope; a CalendarSync seam is reserved so it can attach without reshaping the meeting model. *Rationale*: feature-specific standing decision ("iCalendar (.ics) export at MVP; CalendarSync is a PORT for V2 (no Google/MS calls now)"); .ics is a universal, no-integration export; deferring sync avoids external-service coupling tonight per the standing decisions.
- **C8 — Template composition boundary**: This feature *applies and records* a referenced template's resolved defaults at meeting creation and records any template-declared required steps, but it does not own the template catalog, the per-vertical configuration contents, or the enforcement of required steps — those are feature 011 (with consent enforcement in 012, attendance in 013). Required steps are never silently skipped here; the meeting carries the requirement for the owning feature to enforce. *Rationale*: build-order rule — 011 is higher-numbered and depends on 001–010; this feature provides the composition point and a template-resolution seam with a safe default (plain org defaults when no template), recorded in plan.md "Deferred dependencies". Recording resolved values at creation prevents later template edits from rewriting historical meetings (audit integrity, Article XIV).
- **C9 — Reminder scheduling vs delivery boundary, and missed-tick policy**: This feature owns the reminder *schedule* (which reminders exist and their due times, computed server-side and server-authoritative) and emits a reminder-due signal idempotently at each due time; *delivery* (email now, SMS later, retries, receipts) is owned by feature 016 and is consumed here via a notification seam (stub now). Missed ticks (downtime) are detected on recovery and either fired late with a staleness marker (occurrence still upcoming) or skipped (occurrence passed) — never lost silently — and a missed scheduling tick is treated as an operational incident. *Rationale*: constitution Article X (server-authoritative, idempotent, bucketed, health-monitored scheduling; missed tick = P0) and the feature-specific standing decision ("Reminder DELIVERY is owned by feature 016 — emit reminder schedule intent through a NotificationPort stub; reminder SCHEDULING truth lives here, server-authoritative"). Default reminder offsets (24h and 10m before) are starting values that template config (011) may later override.

## Assumptions

- **Identity & roles exist (feature 001)**: accounts, organizations, the six-role model, guest identities, and tenant isolation are provided by feature 001. This feature reuses the guest-identity/attribution model for participant joins and the role model for gating, and assumes the feature-001 token pattern for scoped, expiring join links.
- **Audit backbone sequencing (feature 009)**: the tamper-evident, hash-chained audit log is feature 009. This feature defines which meeting events must be recorded and with what fields and emits them through a single recording interface from day one, so events captured before 009 lands migrate into the backbone without loss.
- **Reminder delivery is feature 016**: a reminder *delivery* capability (email transactional adapter now, SMS later) is owned by feature 016. This feature emits a reminder-due signal through a notification seam (stubbed now), and treats the schedule itself as the server-authoritative truth.
- **Plan tiers are feature 015**: numeric plan limits (duration cap, concurrent-meeting cap) are defined by feature 015. This feature enforces configured limits via a plan-limits seam and behaves permissively when none are configured.
- **Template catalog is feature 011**: vertical template definitions and required-step enforcement are feature 011 (with 012/013 for consent/attendance). This feature consumes a template reference, applies/records resolved defaults, and uses plain org defaults when no template is given.
- **Lobby/admission is feature 003 and media is feature 004**: this feature decides that a meeting exists, its admission *policy default*, and the join links; holding/admitting arrivals (003) and running the call (004) are separate. The "join" acceptance scenarios hand off to those features at the appropriate step.
- **Server-authoritative scheduling infrastructure**: time-based firing (occurrence materialization extension, reminder firing) is executed server-side, idempotently and health-monitored, per Article X; clients never hold scheduling truth. The concrete scheduler technology is chosen in the plan; the standing decision favors a durable, locking, server-side scheduling mechanism now, escalating to a dedicated job system later as scale demands.
- **Single deployment region / residency**: all meeting and schedule data resides in-region per the DPDP residency baseline (Article IV); no cross-region replication is specified.
- **Verticals do not change the meeting model**: niche-aware UX (labels, defaults, prompts) is driven by templates and i18n; the underlying meeting/occurrence/link/reminder model is identical across verticals.
- **Default reminder set and join window are starting defaults**: 24h+10m reminders and a 15-minute early/late join window are reasonable defaults chosen here; they become template/org-configurable through feature 011 without changing this feature's model.
