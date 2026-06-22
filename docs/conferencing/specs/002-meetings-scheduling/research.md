# Research: Meeting Creation & Scheduling (002)

**Date**: 2026-06-11 · **Spec**: [spec.md](./spec.md) · **Constitution**: `.specify/memory/constitution.md`

Generated in autonomous (overnight) mode. Every clarify-focus item and technical unknown is
resolved here with a decision, rationale, and the alternatives considered. Resolutions trace to
the spec's Clarifications (C1–C9), the feature-specific standing decisions, the constitution
(Articles I–XX), and the existing feature-001 scaffold (whose patterns this feature mirrors
exactly). Decision ids are referenced from [plan.md](./plan.md) and [data-model.md](./data-model.md).

---

## Clarify-focus resolutions

### R1 — Recurrence rule scope (C1)

**Decision**: Recurrence is modelled on the RFC 5545 (iCalendar) recurrence rule and expanded
with the **`rrule` pure-JS library** (`rrule@^2.8`). Supported MVP/V1 surface: `FREQ` of
`DAILY | WEEKLY | MONTHLY`, `INTERVAL` (every N units), `BYDAY` for weekly weekday selection,
and termination by either `UNTIL` (end date) or `COUNT`. A rule yielding zero occurrences is
rejected (`RECURRENCE_EMPTY`). Unbounded rules (no `UNTIL`, no `COUNT`) are permitted but
materialized only within a rolling horizon (R6). The canonical rule is stored as an RFC 5545
`RRULE` string plus structured columns for indexing/validation.

**Rationale**: The feature-specific standing decision names `rrule` explicitly ("Recurrence via
RRULE (rrule pure-JS lib)"). RFC 5545 is the de-facto standard and exports losslessly to the
`.ics` calendar file (R8), so the same rule string drives both occurrence generation and export
— no second representation to keep in sync. `rrule` is pure JavaScript (no native build), matching
the repo's hard constraint that pnpm `allowBuilds` lists only known native packages and the
Prisma-7-Rust-free posture.

**Alternatives considered**: (a) A hand-rolled recurrence calculator — rejected: DST-correct,
BYDAY-correct expansion is exactly the bug-prone surface `rrule` already solves, and we would
still need to translate to RFC 5545 for `.ics`. (b) `luxon`-only manual stepping — rejected: no
RRULE parse/serialize, so export drifts. (c) Storing only structured columns without the RRULE
string — rejected: forces re-serialization logic for `.ics` and loses round-trip fidelity.

### R2 — Timezone source of truth & DST (C3)

**Decision**: Each meeting stores **a timezone (`timezone`, IANA id, e.g. `Asia/Kolkata`)** as
the source of truth for occurrence and reminder computation, defaulting to the organization's
default timezone and overridable per meeting by the scheduler. Each occurrence stores an
**absolute instant in UTC** (`startsAt: DateTime`, persisted as `timestamptz`) plus its
inherited `timezone` and `durationMinutes`; never a local-only wall-clock. Display is always
converted to **each attendee's own local timezone** at render time on the client. Recurring
occurrences preserve **wall-clock local time** across DST: the RRULE is expanded against the
meeting timezone so "16:00 weekly" stays 16:00 local and the UTC instant shifts by the offset
change. DST edge rules: **spring-forward gap → shift to the next valid instant**; **fall-back
overlap → choose the earlier offset**. These rules are implemented deterministically with
`luxon` (`DateTime.fromObject({...}, { zone })`, inspecting `.isValid`/offset) when converting
each RRULE-yielded wall-clock to UTC.

**Rationale**: Feature-specific standing decision ("store UTC + IANA tz, never local-only").
Storing the *zone* (not a fixed offset) is mandatory for correct DST behavior across a series.
Per-attendee display satisfies acceptance scenarios US1-AS2 and US2-AS5. Deterministic gap/overlap
rules make occurrence instants testable (SC-003 DST suite). The org default timezone is not yet a
column on `Organization` (feature 001 did not add one) — see R12 (deferred dependency / additive
field). `luxon` is already a natural companion to `rrule` for zone-aware instant math and is pure JS.

**Alternatives considered**: (a) Store local wall-clock + offset — rejected: offsets are wrong
after a DST transition; the spec explicitly forbids local-only. (b) Use `Intl`/`Temporal` instead
of `luxon` — `Temporal` is not yet stable in Node 24 LTS without a flag; `luxon` is the pragmatic,
well-tested choice and pairs with `rrule`'s `Luxon`-friendly output. (c) Compute occurrence
instants lazily on read — rejected: occurrences are addressable entities (overrides, per-occurrence
links, per-occurrence reminders) and must be persisted (C1, FR-013/FR-021/FR-035).

### R3 — Join-link model: per-participant vs shared, per-occurrence vs series, expiry/revocation (C2)

**Decision**: Reuse the **feature-001 signed-token pattern** (`TokenService` jose HS256 JWTs with
a `purpose` claim) extended with two new purposes: **`meeting_host`** and **`meeting_participant`**.
A `JoinLink` row is the server-side authority (token claims are convenience; the DB row is
re-checked on every use, exactly as feature-001 guest authorizations are — see `guest.controller.ts`).
Each meeting yields **at least one host link and one participant link**. The participant link is a
**shareable scoped link** (not unique per person) — one link a host distributes; the *joiner's
identity* is captured at join time via the **feature-001 guest model** (`GuestIdentity` +
`GuestJoinAuthorization`), so attribution does not require per-person links. For recurring series,
links are **per-occurrence-scoped by default** (`JoinLink.occurrenceId` set): a link admits only to
its occurrence; cancelling/skipping one occurrence invalidates only that occurrence's links. All
links are **time-bounded to the join window** (R7) and **revocable** (`revokedAt`); cancelling a
meeting/occurrence revokes its links immediately (FR-023). Host links carry host scope and never
appear on a low-friction path.

**Rationale**: Feature-specific standing decision ("join links = signed scoped expiring tokens
(reuse the token pattern from 001 guests) with host vs participant scopes, revoked on cancel"). A
shareable participant link preserves low-friction joining (Article III); per-join identity capture
preserves attribution (Article XIV) and reuses 001's `GuestIdentity` so there is one attribution
model across the product. Per-occurrence scoping makes cancellation precise (Article I) without
nullifying a whole series. Re-checking the DB row on use (not trusting the JWT alone) is the same
revocation-is-immediate property feature 001 established (research R7 there).

**Bridge to feature 001's `meetingRef`**: feature 001 deliberately left `GuestJoinAuthorization`
/ `GuestIdentity` with an **opaque `meetingRef` string** "until feature 002 adds Meeting FK
(additive)" (schema comment + contracts/guests.md). This feature sets `meetingRef` to the
`MeetingOccurrence.id` (or `Meeting.id` for non-recurring) so existing guest identify/resume flows
work unchanged, and adds the `JoinLink` row as the issuing record. We do **not** rewrite the guest
models; we populate their existing fields with real meeting ids and keep `meetingRef` as the join
key (the non-correlation guarantee in contracts/guests.md still holds — distinct occurrences ⇒
distinct refs ⇒ disjoint guest identities).

**Alternatives considered**: (a) Per-person unique participant links — rejected: defeats
low-friction sharing (a host would mint a link per invitee) and 001 already attributes by per-join
identity capture. (b) Series-level shared links — rejected by C2's "per-occurrence by default":
a single cancelled session must not be joinable, and a series link cannot express that. (c) A brand
new guest model for meetings — rejected: duplicates 001 and violates "reuse the 001 guest model".

### R4 — Plan-tier limits: max duration / concurrent meetings (C4)

**Decision**: Define a **`PlanLimitsPort`** (in this module, `meetings/plan-limits.port.ts`) with a
single method returning the limits in force for an organization
(`{ maxDurationMinutes: number | null; maxConcurrentActiveMeetings: number | null }`). Bind a
**permissive default adapter** (`UnlimitedPlanLimitsAdapter`) that returns `{ null, null }` (no
limit). The MeetingsService consults the port at create/start; a configured limit that would be
exceeded refuses with `PLAN_LIMIT_EXCEEDED` (403). When the port returns `null` for a dimension,
that dimension is unbounded and creation proceeds. Feature 015 (billing) later provides the real
adapter; this feature never invents numeric values.

**Rationale**: Build-order rule — 015 is higher-numbered and owns plan tiers; this feature depends
on a port with a safe permissive default and records the seam (C4, plan.md "Deferred dependencies").
This mirrors feature 001's port discipline (`EmailPort` + `DevMailboxAdapter`, `PasswordBreachPort`
+ bundled adapter). Refusing only *configured* limits honors Article V without coupling to billing
internals.

**Alternatives considered**: (a) Hard-code MVP limits here — rejected: 015 owns the values;
duplicating them creates two sources of truth. (b) No seam at all (always unlimited) — rejected:
FR-039 requires the enforcement point to exist now so 015 only supplies values; SC-012 tests the
seam.

### R5 — Who may create/schedule, and delegation (C5)

**Decision**: Extend the feature-001 RBAC matrix (`packages/shared/src/rbac.ts`) additively with
meeting permissions and a per-host **delegation** concept:

- New permissions: `meeting:create`, `meeting:read`, `meeting:read:any`, `meeting:update`,
  `meeting:cancel`, `meeting:delegate:manage`, `meeting:schedule:delegated`.
- Role grants (FR-026): **Owner/Admin** → all meeting permissions org-wide (including
  `:read:any`, `:delegate:manage`); **Host** → `meeting:create/read/update/cancel` (own meetings,
  enforced as a query-level `hostAccountId = self` filter at the data-access layer, exactly like
  001's HOST "own scope" for guests); **Assistant** → `meeting:read`, `meeting:schedule:delegated`,
  **and** `meeting:create/update/cancel` (acts only within an explicit `MeetingDelegation`);
  **Participant** → none; **Auditor** → `meeting:read` / `meeting:read:any` (read-only; any write
  attempt denied and audited).

  **Why the Assistant holds the write permissions (critical guard/service split)**: the feature-001
  `PermissionsGuard` is **role-only** — it accepts a single `@RequirePermission(...)` and checks
  `ROLE_PERMISSIONS[role].has(permission)` with no OR/alternative-permission path
  (`apps/api/src/rbac/permissions.guard.ts`). The meeting write endpoints are decorated
  `meeting:create` / `meeting:update` / `meeting:cancel`. If the Assistant did **not** hold those
  permissions, the guard would reject every delegated create/edit/cancel with `PERMISSION_DENIED`
  **before** the service-layer delegation check ran — making US8-AS1/AS3 impossible. So the Assistant
  is granted the write permissions at the role level (identical to how HOST holds them), and the
  **delegation requirement is enforced at the service layer** — exactly the same pattern as HOST
  own-scope: the guard stays role-only, and ownership/delegation is a data-access/service concern. A
  non-delegated Assistant setting `hostAccountId` is denied by the service check (403
  `DELEGATION_REQUIRED`, audited), so default-deny still holds. `meeting:schedule:delegated` is
  retained as the explicit marker the service reads to know "this actor may act for a host **only**
  via a live delegation" (vs. HOST acting on own meetings).
- **Delegation** is a new tenant-owned `MeetingDelegation(hostAccountId, assistantAccountId,
  grantedByAccountId, revokedAt)`. An Assistant creating/editing/cancelling for a host requires a
  live delegation row; the meeting's `hostAccountId` is the practitioner, `createdByAccountId`/audit
  actor is the Assistant (FR-027). No delegation ⇒ 403 `DELEGATION_REQUIRED`, audited.
- **Overlap/double-booking**: permitted but surfaced as a **non-blocking conflict warning** in the
  create/update response (`conflicts: [...]`); never hard-blocked (C5, edge case).

**Rationale**: Constitution Article VI (least privilege, separation of duties) and the feature-001
six-role model. Delegation reflects real practice operations (a coordinator books for a clinician)
while preserving accurate audit attribution (Article XIV). The "own meetings" restriction as a
data-access-layer filter (not a guard concern) is the exact pattern feature 001 documented for HOST
guest scope (rbac.ts comment + `GuestsService` own-scope filters). Non-blocking conflict avoids
over-constraining legitimate back-to-back / parallel-room scheduling.

**Alternatives considered**: (a) A generic ACL table — rejected: over-engineered vs. the six fixed
roles that are "product law" (rbac.ts); delegation is the one additional relationship the spec
requires. (b) Hard-block overlaps — rejected by C5 (hosts legitimately run parallel rooms / tight
schedules). (c) Put the own-meeting check in the guard — rejected: 001 deliberately keeps
ownership filtering at the query layer so the guard stays role-only.

### R6 — Occurrence materialization horizon (C1, edge: unbounded recurrence)

**Decision**: Recurring series materialize occurrences within a **rolling horizon of 90 days**
(configurable via env `MEETINGS_MATERIALIZE_HORIZON_DAYS`, default 90). At create time, all
occurrences up to `min(series end, now + horizon)` are materialized. A **server-authoritative
sweeper** (`@nestjs/schedule`, hourly) extends materialization as time advances using
`SELECT … FOR UPDATE SKIP LOCKED` to claim series due for extension, and logs a per-run heartbeat
(Article X). Bounded series (`UNTIL`/`COUNT`) within the horizon are fully materialized at create.
The horizon prevents infinite expansion (Article IX data-minimization) while keeping upcoming
occurrences always ready.

**Rationale**: C1 mandates a rolling horizon for unbounded recurrence; Article X mandates
server-authoritative, idempotent, health-monitored firing. This reuses feature 001's exact sweeper
pattern (`invitation-expiry.sweeper.ts`: `@Cron` + `FOR UPDATE SKIP LOCKED` + idempotent guarded
update + structured heartbeat) so there is one scheduling idiom in the codebase.

**Alternatives considered**: (a) Materialize the entire series eagerly — rejected: unbounded series
are infinite; even bounded long series waste storage (Article IX). (b) Fully lazy/virtual
occurrences — rejected: occurrences must be addressable for overrides, links, and reminders. (c)
Horizon as a hard-coded constant — rejected: ops may need to tune it; env-config matches 001's
`env.ts` discipline.

### R7 — Join window defaults (C6)

**Decision**: For scheduled meetings the participant **join window opens 15 minutes before start**
and entry is allowed **until scheduled end + 15 minutes grace** (`JOIN_WINDOW_OPEN_MIN=15`,
`JOIN_GRACE_MIN=15`, env-configurable). Instant meetings are joinable immediately on creation until
ended. Before the window: a valid link returns a `not_yet_started` state (with the attendee's local
start time), not admission. After end+grace: `meeting_ended`. Join-link token `exp` is set to
`scheduledEnd + grace` so an expired token and a closed window coincide.

**Rationale**: Article I (security by default) — a bounded window limits stale-link exposure;
15-minute early/late windows are professional defaults that avoid locking out slightly-early/late
clients. C6 explicitly states these starting values, later template/org-configurable (feature 011).

**Alternatives considered**: (a) Always-open links — rejected: violates Article I and the
"meeting ended" acceptance scenario. (b) Zero grace — rejected: penalizes legitimately-late
clients; the spec's edge cases call for a grace.

### R8 — Calendar integration scope: export now, sync later (C7)

**Decision**: **One-way iCalendar (`.ics`) export at MVP**, generated server-side with the
**`ics` pure-JS library** (or hand-assembled RFC 5545 if `ics` proves limiting — both are
pure JS; decision recorded as `ics@^3`). Export endpoints produce a `text/calendar` body for a
scheduled meeting (`VEVENT` with title, `DTSTART`/`DTEND` in UTC + `VTIMEZONE`-aware display,
duration, and a role-appropriate join URL) and for a recurring series (`RRULE` + `EXDATE` for
skips + override `VEVENT`s with `RECURRENCE-ID`). A cancelled meeting exports as `STATUS:CANCELLED`
or yields no event (never an active event — FR-033). **Two-way sync is V2**: a `CalendarSyncPort`
interface is *declared* (no adapter, no Google/MS calls) so it can attach later without reshaping
the meeting model (FR-034).

**Rationale**: Feature-specific standing decision ("iCalendar (.ics) export at MVP; CalendarSync is
a PORT for V2 (no Google/MS calls now)"). `.ics` is universal and integration-free. The stored
RRULE string (R1) feeds export directly. Deferring sync avoids external-service coupling tonight
(general standing decision).

**Alternatives considered**: (a) Client-side `.ics` generation — rejected: Article XI/XIX
(server is the source of truth; the join URL and recurrence must be authoritative). (b) Build the
sync port's adapter now — rejected by C7 (V2, no external calls tonight).

### R9 — Reminder scheduling vs delivery, and missed-tick policy (C9)

**Decision**: This feature **owns the reminder schedule** (`ReminderScheduleEntry` rows: which
reminders exist + each due instant, computed server-side from the occurrence's stored start and
timezone) and **emits a reminder-due signal idempotently** at each due time via a sweeper. Delivery
(email now, SMS later) is **feature 016**, consumed through a **`NotificationPort`** stub
(`meetings/notification.port.ts`) with a **`LoggingNotificationAdapter`** default that logs the
delivery intent without sending. The `reminder.fired` **audit** is emitted by the sweeper (which owns
the `PENDING → FIRED` transition), not by the notification adapter — so the audit is exactly-once and
does not depend on which adapter (logging stub now, feature-016 sender later) is bound. Default reminder offsets: **24h and 10m before**
each occurrence (`REMINDER_OFFSETS_MIN=1440,10`, configurable; template config in 011 may override
later). **Idempotent firing**: a reminder row transitions `PENDING → FIRED` under a guarded
`updateMany(where status=PENDING)` so duplicate ticks/restarts never double-fire (exactly the 001
sweeper idempotency property). **Reschedule/cancel** recomputes or cancels pending reminders
(FR-037). **Past-at-config** reminders are created `SKIPPED`, never fired retroactively. **Missed
tick**: on recovery the sweeper detects due-but-unfired rows and either fires late with a
`stale: true` marker (occurrence still upcoming) or marks `SKIPPED` (occurrence passed) — never
silently lost; a missed scheduling tick is a P0 operational concern (Article X), surfaced via the
heartbeat log.

**Rationale**: Constitution Article X (server-authoritative, idempotent, bucketed, health-monitored;
missed tick = P0) and the feature-specific standing decision ("Reminder DELIVERY is owned by 016 —
emit reminder schedule intent through a NotificationPort stub; reminder SCHEDULING truth lives here,
server-authoritative"). Reuses the 001 sweeper idiom and port discipline.

**Alternatives considered**: (a) Compute reminder times on the client — rejected: Article X (clients
never own scheduling truth). (b) Fire reminders directly to email here — rejected: 016 owns delivery;
this feature must stay at the firing seam. (c) BullMQ + Redis now — rejected: the standing decision
defers BullMQ "until scale demands"; `@nestjs/schedule` + `FOR UPDATE SKIP LOCKED` is the chosen MVP
mechanism (matches 001 and the stack reference).

### R10 — Template composition boundary (C8)

**Decision**: This feature **applies and records** a referenced template's resolved defaults at
creation via a **`MeetingTemplatePort`** (`meetings/meeting-template.port.ts`) returning the
resolved config for a `templateId` (admission policy, recording default, layout/mode, reminder
flow, required-steps declaration). A **`NoTemplateAdapter`** default returns the organization's
plain defaults (so a meeting created without a template is clearly unassociated). The resolved
values are **snapshotted onto the meeting** (`Meeting.appliedTemplateConfig: Json`,
`Meeting.templateId: String?`) at creation so later template edits never rewrite history (FR-030).
Template-declared **required steps are recorded** on the meeting (`requiredSteps: String[]`) and
**never silently skipped** — the owning features (011 enforcement, 012 consent, 013 attendance)
enforce them at their lifecycle points. Feature 011 later provides the real adapter and catalog.

**Rationale**: Build-order rule — 011 is higher-numbered and depends on 001–010; this feature
provides the composition point + a resolution seam with a safe default, recorded in plan.md
"Deferred dependencies" (C8). Snapshotting resolved values at creation preserves audit integrity
(Article XIV) — historical meetings are immutable to later template edits.

**Alternatives considered**: (a) Store only `templateId` and resolve live on read — rejected:
later template edits would silently rewrite historical meetings (violates FR-030 / Article XIV).
(b) Build the template catalog here — rejected by C8 (011 owns it). (c) Inline template config in
the Meetings module — rejected: couples scheduling to vertical config that 011 owns.

---

## Supporting technical decisions

### R11 — Meeting lifecycle state machine

**Decision**: `MeetingStatus` enum: `SCHEDULED | STARTED | ENDED | CANCELLED` (meeting level);
`OccurrenceStatus` enum: `SCHEDULED | STARTED | ENDED | CANCELLED | SKIPPED` (occurrence level).
Valid transitions only (FR-024): `SCHEDULED → STARTED → ENDED`; `SCHEDULED → CANCELLED`;
`STARTED → ENDED | CANCELLED`; occurrence adds `SCHEDULED → SKIPPED`. Instant meetings are created
directly in `STARTED`. Any action requiring an incompatible state (editing/rescheduling a cancelled
or ended meeting/occurrence) is rejected with **`INVALID_MEETING_STATE` (409)** and no change
(Article XII semantics, exactly as 001 returns 409 for invalid transitions).

**Rationale**: FR-024 + Article XII (invalid transitions → explicit 409, never silently coerced).
Two enums because an occurrence can be cancelled/skipped independently of its parent series (C1).

### R12 — Organization default timezone (additive field on feature-001 model)

**Decision**: Add `defaultTimezone String @default("Asia/Kolkata")` to the existing
`Organization` model (feature 001) as an **additive, non-breaking** column. New meetings default
their `timezone` to this value (FR-010). This is the one place this feature touches a feature-001
model; it adds a column with a default, never rewrites existing fields (build-order rule: additive
migration only).

**Rationale**: FR-010 needs an org default timezone; feature 001 did not add one. A nullable/
defaulted additive column is the constitution-sanctioned additive migration (Article XVI) and does
not alter 001's behavior. Default `Asia/Kolkata` matches the DPDP in-region (AWS Mumbai) baseline
and the tele-therapy MVP vertical.

**Alternatives considered**: (a) Store the org default timezone in env/config — rejected: it is
per-organization tenant data, not deployment config. (b) Require timezone on every meeting with no
org default — rejected: FR-010 explicitly wants an org default that the scheduler may override.

### R13 — Audit event catalog extension (Article XIV, pre-009)

**Decision**: Extend the shared audit action catalog (`packages/shared/src/audit.ts`
`IDENTITY_ACCESS_ACTIONS` → add a sibling export or widen the union) with meeting actions:
`meeting.created`, `meeting.updated`, `meeting.rescheduled`, `meeting.cancelled`,
`meeting.started`, `meeting.ended`, `occurrence.updated`, `occurrence.rescheduled`,
`occurrence.skipped`, `occurrence.cancelled`, `series.updated`, `series.cancelled`,
`joinlink.issued`, `joinlink.revoked`, `reminder.scheduled`, `reminder.fired`,
`reminder.skipped`, `delegation.granted`, `delegation.revoked`. All meeting events emit through the
existing **`AuditRecorder`** port into the 009-shaped `AuditEvent` table (append-only by convention
until 009's triggers land — the same recorded Article XIV exception as feature 001). Typed event
constructors live in `apps/api/src/audit/meeting-events.ts` mirroring `identity-access-events.ts`.

**Rationale**: FR-025 + Article XIV; feature 001 established the single recording interface and the
"emit through the same port until 009 hardens storage" exception. Reusing it means no meeting event
is lost or reshaped when 009 lands. The action catalog must be extended because 001's enumeration
has no meeting actions; the `AuditRecorder` validates against the known-actions set, so the new
actions must be registered there.

**Two registration points (both required)**: (1) the *compile-time* type — widen the shared
`AuditEventInput.action` field to `IdentityAccessAction | MeetingAction` in
`packages/shared/src/audit.ts` so the typed constructors type-check; (2) the *runtime* allowlist —
the API recorder (`apps/api/src/audit/audit-recorder.service.ts`) builds
`KNOWN_ACTIONS = new Set(IDENTITY_ACCESS_ACTIONS)` and **throws `Unknown audit action` for anything
absent**, so it must become `new Set([...IDENTITY_ACCESS_ACTIONS, ...MEETING_ACTIONS])`. Widening the
shared type does NOT widen the runtime Set — they are independent edits in different packages
(tasks T010 + T016b). Omitting the runtime edit makes every meeting audit emission throw at runtime.

**Alternatives considered**: (a) A separate meeting-audit table — rejected: Article XIV wants one
tamper-evident log; 009 hardens one table. (b) Free-form action strings — rejected: `AuditRecorder`
enforces a known-actions allowlist (defense in depth); strings must be registered.

### R14 — Frontend surface split & contract-driven mocks

**Decision**: Follow the feature-001 split. **`apps/web`** owns the practitioner scheduler
(create instant/scheduled/recurring, recurrence editor with single-vs-series semantics, timezone-
aware pickers, shareable-link panel, `.ics` download) and the **participant join surface**
(timezone-aware "starts at <local time>" / "not yet started" / "cancelled" / "ended" states,
display-name-only join reusing the 001 guest flow). **`apps/admin`** owns org-wide meeting
metadata views, delegation management, and the meeting audit view. Both consume `@repo/api-client`
**only** (Article XIX) and mock HTTP from the generated OpenAPI via `openapi-msw` (Article XX),
exactly as 001 did. All strings via react-i18next (en + hi); date/time localized via the same
formatting approach 001 uses.

**Rationale**: Article XIX/XX + the feature's plan prompt ("apps/web + apps/admin"). Mirroring 001's
`pages/ + hooks/ + locales/` convention keeps one frontend idiom. Timezone display is a client
concern (R2): the server returns UTC instants + the meeting timezone; the client converts to the
viewer's local zone.

**Alternatives considered**: (a) Put scheduling in `apps/admin` — rejected: practitioners schedule
their own sessions (self-service), which is `apps/web`'s role per 001's split. (b) A bespoke fetch
layer for `.ics` download — rejected: Article XIX; the generated client handles the `text/calendar`
response (binary/text body via openapi-fetch `parseAs`).

---

## Recorded assumptions

1. **Identity, roles, guests, tenant isolation exist (feature 001)** and are reused unchanged:
   the six-role matrix, `createTenantClient` data-access scoping, the `AuditRecorder` port, the
   `TokenService` signed-token pattern, and the `GuestIdentity`/`GuestJoinAuthorization` attribution
   model. This feature extends them additively (new permissions, new token purposes, new audit
   actions, populated `meetingRef`).
2. **Audit backbone is feature 009**: meeting events are emitted through the same `AuditRecorder`
   port into the 009-shaped table; the hash chain + append-only DB triggers are 009's deliverable
   (recorded Article XIV exception, inherited from 001).
3. **Reminder delivery is feature 016**: this feature emits reminder-due signals through a
   `NotificationPort` stub and treats the schedule itself as server-authoritative truth.
4. **Plan-tier numeric limits are feature 015**: enforced here via `PlanLimitsPort`; permissive
   when unconfigured.
5. **Template catalog + required-step enforcement are feature 011** (with 012 consent, 013
   attendance): consumed here via `MeetingTemplatePort`; plain org defaults when no template.
6. **Lobby/admission is feature 003, media is feature 004**: this feature decides a meeting exists,
   its admission *policy default* (a value carried from a template/creation), and the join links; it
   hands off to 003 at the join step and never runs the call.
7. **Single deployment region / residency**: all meeting and schedule data resides in-region per
   the DPDP baseline (Article IV); no cross-region replication.
8. **Verticals do not change the meeting model**: niche-aware UX is i18n + template config; the
   meeting/occurrence/link/reminder model is identical across verticals (spec Assumptions).
9. **No live external services tonight**: SFU (LiveKit), email/SMS, calendar sync, and billing are
   behind ports/stubs and are not called in dev/tests (general standing decisions).
10. **Default reminder set and join window are starting defaults** (24h+10m; 15-min early/late
    window), env-configurable now and template/org-configurable via 011 later, without model change.
