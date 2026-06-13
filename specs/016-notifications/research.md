# Phase 0 Research: Notifications & Reminders (016)

All `/speckit.clarify` focus items and every design unknown are resolved here (autonomous
mode — no user available). Each entry is **Decision / Rationale / Alternatives considered**,
grounded in the constitution (Articles I–XX), the blueprint stack reference, the existing
scaffold, and the orchestration standing decisions. Items already settled in the spec's
Clarifications section are restated tersely with the *engineering* decision attached.

---

## R1 — Channels at each phase + provider choice (DLT compliance for India SMS)

**Decision**: **EMAIL is the only channel at MVP/V1**, delivered by a transactional
**EmailNotificationAdapter in NO-LIVE-SEND mode** — it renders the subject/body and persists a
`NotificationLog` row (status `RENDERED` — the NO-LIVE-SEND "would-send" terminal-success state;
see data-model §1 for the canonical `NotificationDeliveryStatus` enum), then calls the existing `EMAIL_PORT`
whose dev binding (`DevMailboxAdapter`) captures in memory and **transmits nothing**. The
`NotificationPort`, every new delivery seam, and `NotificationLog` all carry a `channel`
dimension (`NotificationChannel` enum, only `EMAIL` populated now). **SMS/push are V2**;
**India SMS DLT compliance** (registered sender IDs + DLT-approved templates) is documented as
a V2 requirement and **not implemented**.

**Rationale**: The feature-specific standing decision ("EMAIL first via a transactional
EmailAdapter in NO-LIVE-SEND mode; SMS/push are V2") and the blueprint phasing. Reusing the
existing `EMAIL_PORT`/`DevMailboxAdapter` (feature 001) means tests already have a mailbox to
assert against and no live SMTP is contacted (Article IV in-region; standing decision: mock
external services). Carrying `channel` now satisfies FR-031 (designed-for V2) at zero extra
cost.

**Alternatives considered**: (a) Build a brand-new email transport — rejected; 001's
`EMAIL_PORT` + `DevMailboxAdapter` already exist and are the documented no-live-send path. (b)
Ship SMS behind a stub now — rejected; DLT compliance is non-trivial and explicitly V2; a stub
SMS channel would be dead code. (c) Reuse `EMAIL_PORT`'s typed methods directly for notifications
— rejected; its `EmailTemplate` union is identity-flavored (`invitation`/`verification`/…) and
its `data` is raw tokens. Notifications render a *subject + body* string pair; we add ONE generic
method to the email port (see R11) rather than overload identity templates.

---

## R2 — Reminder lead-time configuration (org default vs. template vs. per-meeting) + quiet hours

**Decision**: Lead-time configuration is **layered, most-specific-wins**:
`per-meeting/template override → org override → vertical default`. The **org layer** is what
this feature owns and exposes for editing; it is **stored where 002 already reads it** —
`OrgMeetingDefaults.reminderOffsetsMinutes` (an existing `Int[]` column the
`OrgDefaultsPort`/`OrgRowDefaultsAdapter` already feeds into the schedule). Feature 016's
lead-time controller is a **thin admin surface over that same column** (it does not introduce a
second source of truth). The **vertical default** seed comes from the env `REMINDER_OFFSETS_MIN`
(002's `RemindersService.defaultOffsets()`) plus a per-vertical recommendation table this
feature documents. The **due-instant computation and the schedule remain feature 002's**
(`RemindersService` + `ReminderSweeper`). **Quiet hours are V2** (a documented do-not-disturb
window shifting non-urgent delivery); MVP/V1 delivers at the computed due time. Urgent
event-driven alerts (someone-waiting, recording-started) are **never** subject to quiet hours.

**Rationale**: Avoids a competing lead-time store — `OrgMeetingDefaults.reminderOffsetsMinutes`
already exists, is already org-scoped, already flows into the schedule, and is already audited
via `admin.org_defaults.updated` (014). Most-specific-wins matches the product-wide precedence
pattern (011 template resolution, 014 org-default precedence). Keeping due-instant math in 002
respects Article X and the spec's hard boundary (002 owns the schedule). Quiet hours is
explicitly a V2 refinement in the spec Clarifications.

**Alternatives considered**: (a) A new `ReminderLeadTimeConfig` table — rejected for MVP; it
would duplicate `OrgMeetingDefaults.reminderOffsetsMinutes` and risk drift with the schedule
002 already computes from it. The data-model documents this as the V2 extension point if/when
template-level and per-meeting overrides need their own persisted rows beyond what
`Meeting`/template config already carry. (b) Per-meeting lead-time editing in this feature —
rejected; per-meeting offset is a meeting attribute (002), and template-level offset is template
config (011); 016 owns the **org** layer + the **template copy/state** layer only. (c) Quiet
hours at MVP — rejected; out of MVP/V1 scope, and it complicates the exactly-once timing model.

---

## R3 — Template authoring scope and localization

**Decision**: Templates are **organization-configurable per (notification kind, reminder state)**
with **subject + body** in **English and Hindi**, filled from a **bounded, safe placeholder set**
at render time. Storage: one `NotificationTemplate` row per `(organizationId, kind, state, locale)`
(unique). A **safe built-in default** (en + hi) ships in code (`builtin-templates.ts`) for **every**
kind/state, so render order is **org row for the recipient locale → built-in default for that
locale → built-in English default** (never unrenderable, FR-005/FR-015). Authoring is restricted
to **Owner/Admin** (`notification:manage`, mutating + privileged/MFA-gated, the retention
precedent); the log is readable by **Owner/Admin/Auditor** (`notification:read`). A **visual
template designer is V2** — MVP/V1 is structured subject/body fields.

**Placeholder set (bounded, fixed)**: `{{participantName}}`, `{{meetingTitle}}`,
`{{startTime}}` (pre-formatted in the recipient locale + timezone by the renderer),
`{{joinUrl}}` (the join affordance), `{{organizationName}}`, `{{newStartTime}}` (reschedule
only), `{{hostName}}` (waiting alert), `{{certificateUrl}}` (certificate only). Unknown
placeholders are left literal and flagged at save time (a validation warning, not a render
crash). No free-form interpolation, no nested expressions — deterministic + injection-safe.

**Reminder states**: `STARTING_SOON` (the earlier "prepare your documents" nudge) and
`JOIN_NOW` (the near-start prompt). The renderer selects the state from the intent's
`offsetMinutes` against a threshold (default: offset ≤ `JOIN_NOW_THRESHOLD_MIN`, env-tunable,
default 15) — so a 24h reminder renders `STARTING_SOON` and a 10-minute reminder renders
`JOIN_NOW`. Non-reminder kinds have a single implicit state.

**Rationale**: Article II (niche-aware copy + states), the en+hi i18n baseline, Article VI
(authoring is privileged). Bounded placeholders mirror the existing consent-notice approach
(012's `bodyByLocale` JSON) and keep rendering deterministic and testable (SC-005). Built-in
defaults guarantee no "missing template" failure mode (the spec edge case). MFA-gating
`notification:manage` matches `retention:manage`/`consent:manage` (privileged config writes).

**Alternatives considered**: (a) Store all locales in one row as a `bodyByLocale` JSON (the 012
pattern) — viable, but a per-locale row gives a cleaner unique key for "is the hi variant
authored?" fallback logic and a simpler admin diff; chosen the per-`(kind,state,locale)` row.
The data-model notes the JSON alternative as equivalent. (b) Free-form template variables —
rejected (injection/PII-leak risk, non-deterministic rendering). (c) Markdown/HTML rich body —
deferred to V2 with branding (017); MVP is plain subject/body with placeholders.

---

## R4 — Delivery guarantees + de-duplication expectations

**Decision**: Delivery is **exactly-once per logical notification per recipient**, enforced by a
**deterministic dedupe key** stored as a **UNIQUE column** on `NotificationLog`. The key is a
stable string built from the logical identity:
`{organizationId}:{kind}:{sourceEntityRef}:{recipientRef}[:{offsetMinutes}]` (offset only for
reminders; for someone-waiting the `sourceEntityRef` includes a **coalescing-window bucket** —
see R5). The delivery service does a **guarded insert**: attempt `create` with the dedupe key;
on a Prisma `P2002` unique violation, the send already happened → record nothing new and return
a **de-duplicated no-op** (the existing row is the idempotency record). This makes a re-fired
tick / restart / duplicate event / retried webhook safe (FR-003/FR-004, SC-002). **Cancellation
/ reschedule invalidate the pending *schedule* rows (already 002's)** so a stale reminder never
fires; the *notice* delivery is itself dedupe-keyed (cancel twice → one notice). **Provider
webhooks** reconcile a send's status idempotently and never create (R9). **Notable
sends/suppressions/invalidations are audited (009)**; **operational logs redact recipient PII**
(R8).

**Why the row is the idempotency record (crash safety)**: the dedupe-key unique insert commits
*before/with* the "send"; a crash after the insert but before the source marks the intent
complete re-presents the intent, which hits the unique guard and no-ops. A crash before the
insert simply means the intent re-fires and inserts once. There is no window that double-sends.

**Rationale**: Article X (idempotent firing) + Article XII (safe retries; the feature-specific
standing decision is explicit: "dedupe by a deterministic key so a re-fired schedule or retried
webhook never double-sends"). A DB unique constraint is the simplest correct exactly-once
primitive and mirrors the existing `ReminderScheduleEntry @@unique(occurrenceId, offsetMinutes,
channel)` and `Certificate @@unique(org, session, subject)` idempotency patterns.

**Alternatives considered**: (a) An in-memory dedupe cache — rejected; lost on restart (Article
X: a missed/duplicated tick is unacceptable). (b) A separate idempotency table — rejected;
redundant, the `NotificationLog` row already carries the key and is the evidence trail. (c)
Application-level "check then insert" without a unique constraint — rejected; a race between two
concurrent ticks could double-insert; the DB unique guard is the only race-proof option.

---

## R5 — "Someone is waiting" coalescing window

**Decision**: Repeated waiting signals for the **same meeting** within a documented
**coalescing window** (`WAITING_COALESCE_WINDOW_SEC`, env-tunable, default 120s) collapse to a
**single host alert**. Implemented purely through the dedupe key: the `sourceEntityRef` for a
someone-waiting send is `meeting:{meetingId}:bucket:{floor(arrivedAt / windowSec)}` — so all
arrivals in the same time bucket share one key and the second is a de-duplicated no-op. The
in-app live queue (003) is unaffected and still shows every arrival.

**Rationale**: FR-012/SC-003 ("alerted promptly but not spammed") with Article XII. Bucketing
inside the dedupe key needs **no extra state** — it reuses the exactly-once primitive. The host
is alerted on the first arrival of a window (prompt), and subsequent arrivals in the window are
silent at the email channel.

**Alternatives considered**: (a) A debounce timer that waits then sends — rejected; adds latency
(less prompt) and needs durable timer state (Article X). (b) Rate-limit per host — rejected;
coarser than per-meeting and harder to reason about. The bucket approach is stateless + prompt.

---

## R6 — Recipient resolution + locale (the intent does not carry recipients)

**Decision**: 002's `ReminderDueIntent` carries a `recipientScope` (`ALL`/`HOST`/`PARTICIPANTS`)
and ids (`meetingId`/`occurrenceId`), **not a recipient list**. The delivery adapter **resolves
the concrete recipients** for the scope from the meeting's participants/host (org members + guest
identities tied to the occurrence's join links / attendance), then delivers one send per
recipient. **Recipient locale** is resolved via a new **`RecipientLocalePort`** with a safe
default adapter returning the **org default or English** (there is no per-account locale column
in the schema today — confirmed). When 001/014 add a stored recipient locale preference, the
binding repoints; the interface is unchanged. The recipient's PII (email) is fetched only to
deliver; the `NotificationLog` stores a **PII-minimized recipient reference** (see R8).

**Rationale**: The spec is explicit that locale resolution and identity are 001 seams (consumed,
not owned); FR-005 mandates an English fallback that never fails to render. Resolving recipients
in the adapter (not the schedule) keeps 002's schedule recipient-agnostic (it already is) and
puts the "who" decision where the "deliver" decision lives.

**Alternatives considered**: (a) Have 002 enumerate recipients into the intent — rejected;
changes the frozen `ReminderDueIntent` interface and pushes delivery concerns into the schedule.
(b) Add a locale column to `Account` now — rejected; that is a 001 schema change outside this
feature's ownership; the port + safe default is the build-order-correct seam.

---

## R7 — Where each upstream intent is fired (binding points)

**Decision**: Bind real delivery at these exact points, each via the established cross-module
`useExisting` rebinding (interfaces unchanged):

| Source | Seam | Fire point (existing code) | New/rebound |
|---|---|---|---|
| 002 reminder due | `NOTIFICATION_PORT.reminderDue` | `ReminderSweeper.sweep()` already calls it after the guarded PENDING→FIRED | rebind adapter |
| 002 cancellation | `NOTIFICATION_PORT.meetingCancelled` | `MeetingsService.cancel()` (after `reminders.cancelPendingForMeeting`) | **additive method** + call |
| 002 reschedule | `NOTIFICATION_PORT.meetingRescheduled` | `MeetingsService.reschedule()` (after `reminders.recompute`) | **additive method** + call |
| 003 someone waiting | `LOBBY_NOTIFICATION_PORT.someoneWaiting` | `LobbyService` already calls it on arrival | rebind adapter |
| 008 recording started | `RECORDING_NOTIFICATION_PORT.recordingStarted` | `RecordingService.start()` after the committed start transition | **new seam** + call |
| 013 certificate ready | `CERTIFICATE_NOTIFICATION_PORT.certificateReady` | `CertificateService.issueForSession()` per newly-created cert | **new seam** + call |
| 013 no-show / feedback | `CERTIFICATE_NOTIFICATION_PORT.sessionFollowUp` | attendance finalize path (per-recipient, verdict-aware) | **new method** + call |
| 015 billing | `BILLING_NOTIFICATION_PORT.notify` | `BillingTrialSweeper` / webhook already call it | rebind adapter |

**Rationale**: 002's sweeper, 003's lobby, and 015's billing already fire their intents through
their ports — only the binding changes (the precedent the port comments themselves document:
"feature 016 replaces the binding WITHOUT changing this interface"). 008 and 013 have **no
delivery seam today**, so this feature *adds* one (a new port + default logging adapter +
one call after the committed lifecycle transition), exactly mirroring how 002/003 introduced
their seams. The `reminder.fired` audit stays in 002's sweeper (exactly-once, adapter-independent
— FR-009/FR-025).

**Alternatives considered**: (a) Poll for new recordings/certificates with a 016-owned sweeper —
rejected; event-at-source is prompter and reuses the committed transaction's correlation id. (b)
Reshape 002's `reminderDue` to also carry cancel/reschedule — rejected; a single method
overloaded with a "kind" discriminator is murkier than two named methods, and the spec wants the
*notice delivery* (not the schedule) here; additive named methods are cleaner and backward
compatible.

---

## R8 — PII-redacted operational logs + delivery-log recipient reference

**Decision**: `NotificationLog` stores a **`recipientRef`** = a stable non-reversible reference
(sha256 of the lowercased recipient email, truncated to a documented length) **plus** a
**`recipientDisplayName`** (already non-secret, shown in the admin log for operator usefulness) —
but **never the raw email** in the log row used for dedupe/evidence. The raw email is used only
transiently inside the adapter to hand to `EMAIL_PORT`. **Operational/structured (pino) logs**
about delivery log only `{ notificationLogId, kind, channel, status, correlationId }` — **no
clear email/phone/name** (FR-006/SC-006), matching the existing `DevMailboxAdapter` which logs
"metadata only". The admin delivery-log API returns `recipientDisplayName` + `recipientRef` (the
spec's "recipient reference with PII handled appropriately").

**Rationale**: Article IX (data minimization) + Article IV. The sha256 recipientRef is stable
(supports "did we reach this person?" without storing the address) and non-reversible. Display
name is already exposed across the product's admin surfaces (lobby, attendance), so it is not
new PII exposure; the *address* is what we minimize.

**Alternatives considered**: (a) Store the raw email on the log — rejected (FR-006). (b) Store
nothing recipient-identifying — rejected; the admin must answer "who did/didn't we reach"
(FR-030) and dedupe needs a per-recipient component. The hashed ref + display name balances both.

---

## R9 — Provider webhook ingestion (delivery/bounce reconciliation)

**Decision**: A **PUBLIC** `POST /notifications/webhooks/:provider` endpoint (the billing
webhook precedent: `@Public()`, HMAC-signature header + **Zod** validation of the body before
any business logic, Article XVII). The handler: validates → matches the originating send by a
stored **`providerMessageId`** (or the `notificationLogId` echoed back) **within the same org** →
updates that send's `status` (`DELIVERED`/`BOUNCED`/`FAILED`) **idempotently** (a status already
at/past the incoming one, or a duplicate webhook, is a no-op) → **never creates** a send → a
webhook for an **unknown id** or a **cross-tenant** mismatch is rejected (404/ignored ack, never
a new row). In NO-LIVE-SEND mode this is exercised with **simulated, signed webhooks** in tests.

**Rationale**: FR-024/SC-009 + Article XVII (runtime-validate the external boundary) + Article
XII (idempotent). Directly mirrors `billing/webhooks.controller.ts` (HMAC + Zod + exactly-once
by stored ref), so it reuses a proven pattern and the `WEBHOOK_VALIDATION_FAILED` /
`WEBHOOK_STALE_EVENT` error codes already in the catalog.

**Alternatives considered**: (a) Trust the payload without a signature — rejected (Article XVII).
(b) Create a log row if the webhook references an unknown send — rejected (FR-024: never create).
(c) Class-validator DTO instead of Zod for the webhook — rejected; the stack reference and
Article XVII call for **Zod** at external webhook boundaries specifically (the billing precedent).

---

## R10 — Audit catalog + what is "notable"

**Decision**: Add a `NOTIFICATION_ACTIONS` catalog to `packages/shared/src/audit.ts` and
register it in the recorder allowlist (`KNOWN_ACTIONS`), mirroring every prior feature's block:

```
notification.sent              // a notable send actually rendered+recorded (would-send)
notification.suppressed        // a send suppressed (preference / stale / missing-template) + reason
notification.invalidated       // a pending reminder invalidated by cancel/reschedule (the notice side)
notification.bounced           // a provider webhook reconciled a bounce/failure
notification.template_updated   // an Admin authored/edited a template (config-write)
notification.lead_time_updated  // an Admin changed the org reminder lead-time set
```

**Notable** (audited) = cancellation/reschedule notices, billing dunning, certificate-ready,
recording-started, and all suppressions/invalidations/bounces + template/lead-time config
writes. **Not** audited individually = each ordinary reminder send (that is *delivery-log*
evidence, not a trust-relevant audit event — the chat-history-vs-audit precedent), and the
`reminder.fired` transition (already 002's sweeper, exactly-once). Audit bodies carry
**ids/kind/reason/before-after** only — **never the recipient address or the rendered body**
(PII-minimized, the file/recording-events precedent).

**Rationale**: Article XIV + FR-025/SC-007. Without registering the actions, the in-tx audit
write throws "Unknown audit action" (the documented failure mode every prior feature's audit
block calls out). The notable/non-notable split follows the established product convention
(history/telemetry vs. audit) so the trail is signal, not noise.

**Alternatives considered**: (a) Audit every reminder send — rejected; floods the chain with
non-trust-relevant volume; the delivery log is the per-send evidence. (b) Emit the reminder.fired
audit from the delivery adapter — rejected; it must stay in the sweeper to be exactly-once
regardless of bound adapter (FR-009/FR-025, the port comment's explicit note).

---

## R11 — Email port: reuse vs. extend

**Decision**: **Extend** the existing `EMAIL_PORT` with **one** generic method
`sendRendered(to, { subject, body, locale })` (and a matching capture in `DevMailboxAdapter` +
`SmtpAdapter`), rather than overloading the identity-flavored typed methods
(`sendInvitation`/`sendVerification`/…). Notifications render a subject+body string pair, so a
single generic method fits; the dev mailbox captures it the same metadata-only way (no body in
logs). This keeps the email transport one port (one place to wire a live in-region provider in
prod) while not contorting the identity templates.

**Rationale**: DRY (one transport, one no-live-send capture, one prod wiring point) + Article
XVII (the body is data, not logged). The extension is additive and backward-compatible — the
identity methods are untouched.

**Alternatives considered**: (a) A separate `NotificationEmailPort` — rejected; two email
transports to wire to a live provider later, redundant capture/no-live-send logic. (b) Reuse
`sendSecurityNotice` — rejected; semantically wrong and its `data` shape (`{ notice }`) is a
single string, not subject+body+locale.

---

## R12 — Communication preference / consent honoring (012 seam)

**Decision**: A `CommunicationPreferencePort` (new, 012 owns capture later) with a safe default:
**no recorded preference → all types allowed**. The delivery service consults it per (recipient,
kind): an **OPTIONAL** kind (feedback request, no-show follow-up) under a "do not contact"
preference is **suppressed with a recorded reason** (`notification.suppressed`, reason
`comm_preference`); a **COMPLIANCE/NOTABLE** kind (cancellation, reschedule, recording-started,
billing dunning, certificate-ready) follows the documented policy — **not silently dropped**
(it still delivers, the safe default for required notices). Each `NotificationKind` carries an
`optionalVsRequired` classification in `builtin-templates.ts`.

**Rationale**: FR-028 + Article VIII. The safe default (allow when unknown) avoids
over-suppressing during the build-order gap before 012's capture UI exists, while the suppression
*path* is fully wired and testable. The optional/required split prevents dropping a
compliance-relevant notice.

**Alternatives considered**: (a) Suppress everything under any preference — rejected; would drop
required notices (FR-028). (b) Build the consent-capture UI here — rejected; 012 owns it.

---

## R13 — No new sweeper at MVP; delivery runs inline in the bound adapter

**Decision**: This feature **adds no scheduler/sweeper at MVP**. Reminder delivery runs **inline**
in the `reminderDue` adapter, driven by 002's existing per-minute `ReminderSweeper` (which
already holds the server-authoritative tick + missed-tick policy + health heartbeat). Billing
delivery rides 015's `BillingTrialSweeper`/webhook. Event-driven sends (waiting/recording/cert)
fire at-source. The stack reference's "escalate to BullMQ + Redis for durable delayed sends" is
**documented as the V2 scale path** (when notification volume or retry durability demands a
queue); MVP/V1 is the inline + dedupe-key model.

**Rationale**: Article X is already satisfied by 002's sweeper for the only *scheduled* channel
(reminders). Adding a second sweeper would duplicate the tick and risk double-firing. Inline
delivery + the dedupe-key unique guard is exactly-once without a queue. BullMQ is explicitly
"when scale demands" (CLAUDE.md standing decision) — deferred, recorded.

**Alternatives considered**: (a) A 016-owned reminder sweeper — rejected; duplicates 002's
schedule ownership (spec hard boundary) and the tick. (b) BullMQ now — rejected; standing
decision defers it until scale requires; no Redis in dev/tonight.

---

## R14 — Retention of the delivery log (014 seam)

**Decision**: Add `NOTIFICATION_LOG` to the existing `RetentionDataClass` enum and register a
per-class config in 014's `RetentionService.classConfig()` (mode DAYS, a safe default window,
legal-hold-aware). The delete enforcement is honored via the established retention port pattern
with a **no-premature-deletion safe default** (the attendance precedent —
`NoPrematureDeletionRetentionAdapter`), so delivery evidence is not auto-deleted before policy.
The actual org-backed retention adapter + sweep binding is a thin follow-up consistent with
014's model (documented; the seam + data class are added now).

**Rationale**: Article IX (every data class has a retention policy + deletion path) + FR-027. The
log is evidence; the safe default favors not losing it prematurely while wiring the policy hook.

**Alternatives considered**: (a) No retention policy for the log — rejected (Article IX: every
data class needs one). (b) Aggressive default deletion — rejected; the log is the exactly-once
ledger + compliance evidence; the safe default is no-premature-deletion (the attendance/audit
precedent).

---

## Summary of new env knobs (Zod-validated in `config/env.ts`, additive)

| Var | Default | Purpose |
|---|---|---|
| `NOTIFICATION_LIVE_SEND` | `false` | Master no-live-send switch (false everywhere tonight) |
| `JOIN_NOW_THRESHOLD_MIN` | `15` | Reminder offset ≤ this renders the `JOIN_NOW` state |
| `WAITING_COALESCE_WINDOW_SEC` | `120` | Someone-waiting coalescing bucket size |
| `NOTIFICATION_WEBHOOK_SECRET` | (test default) | HMAC secret for provider webhook signature |
| `NOTIFICATION_LOG_RETENTION_DEFAULT_DAYS` | `365` | Safe default retention window for the log |

All resolved — no open `NEEDS CLARIFICATION` remain.
