# Research: Live Class Sessions

**Feature ID:** `043-live-class-sessions`

Record of the key decisions made planning the slice, and the alternatives weighed. Several entries note
where the plan reuses an existing built pattern (023 calendar read model, 028 provider-port +
signed-inbound, 033 reminder schedule) rather than inventing a parallel one.

## Decisions

### D1 — Owned `LiveSession` aggregate (not a derived read model like 023)
A live session has authoritative mutable state the platform must own — a lifecycle (`scheduled → live →
ended | cancelled`), provider meeting coordinates, a per-session recording flag, and a start that can be
rescheduled. **Chosen:** a persisted `LiveSession` table in a new `live-sessions` module. **Alternative:**
project sessions live from some other table the way 023 projects the calendar from `assessment`.
**Why:** unlike 023's calendar (which derives from assessment rows it does not own), there is no
upstream table holding session state — this slice *creates* the synchronous-class concept, so it must
own the aggregate. The calendar then surfaces it the same way it surfaces assessments (D7).

### D2 — Conferencing provider behind a single replaceable port (reuse 028's port pattern)
**Chosen:** a `ConferencingProviderPort` (`Symbol('CONFERENCING_PROVIDER')`) with one shipped adapter,
mirroring 028's `CredentialVerifierPort` / `OutboundHttpPort` shape (interface + `Symbol` token + a
default `@Injectable` adapter bound in the module). Exactly one active provider per org, selected by an
org-level setting; the shipped default is a stub/hosted adapter. **Alternative:** call a specific SDK
(Zoom/Meet) from the service. **Why:** FR-003 mandates the rest of the platform never couple to one
conferencing service; the port keeps Zoom/Meet/BBB/self-hosted as later adapters and keeps the
build/test network-free (the default adapter returns deterministic fake coordinates, exactly as 028's
`StubCredentialVerifier` ships unverified). Concurrent multi-provider per org is out of scope per the
clarification — `OrgConferencingSetting` names one active provider.

### D3 — Degraded-but-recoverable provider create (pending-provider state)
**Chosen:** when scheduling, attempt the provider `createMeeting` call; on provider unavailability the
session is persisted in a `pending_provider` provisioning state (no meeting coordinates yet) and a
worker step (`provisionPending`, SKIP LOCKED) retries the create, rather than failing the schedule.
**Alternative:** fail the whole schedule request if the provider is down. **Why:** FR-002 requires the
session be "recorded as pending-provider rather than lost"; this mirrors 028's durable outbound delivery
(persist first, drain/retry off the request path) and keeps scheduling resilient to a momentary provider
outage. The join entry point reports `not_ready` until coordinates land.

### D4 — Join authorization reuses 015's enrolled check; host = course owner (011)
**Chosen:** a learner gets a join entry point only when `EnrollmentsService.isEnrolled(tenantId,
learnerId, courseId)` is true (and not blocked); host access requires
`PolicyService.canManageResource(actor, { tenantId, ownerId: course.ownerId })` against the session's
course. **Alternative:** a bespoke session-membership table. **Why:** FR-004 ties join to "the same who
is enrolled rule as the rest of the course" (015) and host to "an authorized instructor of that course"
(011) — reusing `isEnrolled` and the course `ownerId` policy keeps one authority for access and avoids a
parallel membership store that could drift from enrollments.

### D5 — Join window is a derived gate, not stored state
**Chosen:** `joinState(session, now)` is computed from `startAt`, `expectedDurationMinutes`, and the org
window settings (`opens = startAt − preOpenMinutes`; `closes = startAt + duration + postEndMinutes`;
defaults 15 / 30). Returns `not_yet_open | open | closed` (and `cancelled` / `not_ready`). **Alternative:**
persist a window-open boolean flipped by a scheduler. **Why:** the window is a pure function of the
absolute start + duration + org config; computing on read is always-consistent after a reschedule with no
flip job to run (the same compute-on-read reasoning as 016's percentage and 023's live calendar). The
learner-facing join coordinate is only handed out when `joinState === 'open'`.

### D6 — Attendance derived from provider signals via 028's signed-inbound pattern
**Chosen:** participant join/leave and recording-ready arrive as **inbound provider signals** verified
exactly like 028's webhooks — `verifyInbound` (HMAC over `<timestamp>.<body>` + ±tolerance freshness)
and an at-most-once dedup on a unique `(tenant_id, source, external_id)`, reusing the
`InboundWebhookEvent` ledger semantics. The signal handler upserts an `AttendanceRecord` (join sets
`joinedAt`; leave sets `leftAt` and accumulates `attendedSeconds`). **Alternative:** learners
self-report, or poll the provider's REST API for a roster. **Why:** FR-006/FR-007 require automatic,
attributed attendance from "authentic, non-stale, non-duplicate" provider signals acted on at most once
— precisely 028's inbound contract. Reusing it avoids a second signature/replay/dedup implementation.

### D7 — Calendar surfacing extends 023's live read model (no projection table)
**Chosen:** 023's `CalendarService.upcoming` is extended to also query `LiveSession` rows for the actor's
enrolled courses and emit a `CalendarEvent` with `type: 'live_session'`, merged and sorted with the
existing `assessment_due` items. **Alternative:** publish sessions into a `CalendarItem` projection
table. **Why:** 023 already aggregates live from source tables scoped by `EnrollmentsService.listMine`;
adding a second source table is a one-query extension that keeps the calendar always-consistent with
session state (including reschedule/cancel) with no projection-maintenance consumer. A `'live_session'`
value joins the `CalendarEvent.type` union. *(This widens 023's currently single-valued `type`.)*

### D8 — Join reminder reuses 033's `ReminderSchedule` (one row, 15-min lead)
**Chosen:** scheduling a session writes a `ReminderSchedule`-style row per enrolled learner with a new
`leadKind = 'live_t15'` (`fireAt = startAt − 15m`), fired by 033's planner/firing tick (raise only when
`firedAt IS NULL`, then set it). Reschedule rewrites `fireAt`; cancel deletes/voids the pending row.
**Alternative:** a bespoke live-session reminder pipeline. **Why:** the clarification fixes a single
15-min-before reminder through the existing 033 pathway; reusing `ReminderSchedule` inherits INV-6's
unique `(tenant, recipient, source, leadKind)` once-per-lead dedup (FR-010, SC-004) and the
no-past-dated-fire guard (FR-011). `live_t15` is start-proximate by design, distinct from the
deadline `h24`/`h1` leads. *(Whether the reminder source column is generalized from `assessment_id` to a
polymorphic `(sourceType, sourceId)` is a 033 coordination point — see follow-ups.)*

### D9 — Recording is org-policy-gated + per-session opt-in + consent-gated, fail-closed
**Chosen:** an `OrgRecordingPolicy` (default `OFF`) bounds whether recording may be enabled; the
instructor sets `recordingEnabled` per session only within the policy; when enabled, accessibility of the
recording to/of a participant is gated on `ConsentService.isGranted(tenant, participant,
'live_recording')` (new purpose), **failing closed** — absent consent the recording is neither shown to
nor (logically) retained for that participant, and minors default to the protective non-recorded choice.
**Alternative:** a simple per-session boolean with no consent gate. **Why:** FR-008 plus the
clarification require the policy baseline + per-session choice + 009 consent ledger + fail-closed for
minors. `isGranted` returning false-on-absent (verified in 009's invariant test) gives the protective
default for free. This is the headline privacy invariant of the slice (Art. VI).

### D10 — Recording stored as a provider reference, accessed via a scoped, short-lived link
**Chosen:** a `Recording` row holds a provider playback reference (`providerAssetId` / `playbackUrl`),
created when the recording-ready signal arrives; learners access it through a route that re-checks
enrolled + consent and returns the (optionally time-boxed) playback URL. **Alternative:** download and
re-host the media. **Why:** FR-008 needs the recording "accessible to the same audience that could join"
once the provider reports ready — a reference + access re-check satisfies that without media-storage
infrastructure this slice does not own. Re-hosting/erasure-of-media is a follow-up.

### D11 — Sensitive actions write append-only audit (II/IX); secrets never exposed
**Chosen:** schedule / reschedule / cancel / recording-available / rejected-or-replayed-provider-signal
each write an append-only `AuditRecord` via the shared `AuditRecordPort` (as enrollments does with
`audit.record({ action: 'enrollment.enrolled', … })`); host coordinates and the provider signing secret
are never placed in audit, logs, or any learner-facing DTO. **Why:** FR-013/FR-014 require durable
accountability without leaking host/provider secrets or another participant's data; the existing audit
port and its append-only trigger set are the established mechanism.

### D12 — One outbox domain event `LiveSessionScheduled` (+ reschedule/cancel) ; no others yet
**Chosen:** emit `LiveSessionScheduled` / `LiveSessionRescheduled` / `LiveSessionCancelled` via the 003
transactional outbox (`appendToOutbox`) in the same tx as the write, single-owner. Attendance/recording
updates do **not** emit outbox events in this release. **Alternative:** an event per attendance/recording
change. **Why:** the calendar reads live (D7) and reminders are written inline at schedule time (D8), so
the only cross-feature consumers needing an event are downstream notifications of schedule changes
(FR-011/FR-012); emitting attendance events with no consumer adds outbox surface for no benefit (the same
restraint 016 applied by not emitting `CourseCompleted`).

## Open follow-ups (carried, not blocking)
- Real Zoom/Meet/BBB and self-hosted adapters behind `ConferencingProviderPort` (D2); the shipped
  default is a deterministic stub adapter.
- Generalizing 033's `ReminderSchedule` source from `assessmentId` to a polymorphic
  `(sourceType, sourceId)` so live sessions reuse the exact table rather than a parallel column (D8) —
  a 033 coordination item.
- Widening 023's `CalendarEvent.type` union to include `'live_session'` in the calendar module (D7).
- Media re-hosting / recording erasure-by-crypto-shred and per-participant recording redaction beyond
  access-gating (D9/D10).
- An instructor "live attendance" real-time view and post-session attendance export (FR-015 ships the
  roll read; live streaming of presence is deferred).
