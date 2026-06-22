# Phase 0 Research: Screen Sharing & Visual Collaboration

Feature `005-screen-share`. This file resolves every `/speckit.clarify`-focus
item for 005, the feature-specific standing-decision questions, and the
integration patterns for extending feature 004. Each entry is **Decision /
Rationale / Alternatives considered**. The clarify-focus items were already
resolved autonomously in the spec's Clarifications section (C1–C7); this file is
the engineering-grounded record that drives the design and tasks.

Sources: the constitution (Articles I–XX), the product blueprint (`spec-kit-prompts.md`
§1 stack, §3 product context, §5 / the "005 — Screen sharing" section), the
project standing decisions (general + feature-specific), and the **already-built**
seams of features 001–004 inspected in code:

- 004 `MediaModule` (`apps/api/src/media/`): the `/session` push-only socket.io
  gateway (`media.gateway.ts`), `SessionRealtimePort` (`session-realtime.port.ts`)
  + its no-op, `MediaServerPort` + `LocalLiveKitAdapter` (`media-server.port.ts`),
  the host-authoritative `MediaModeService` LWW pattern (`media-mode.service.ts`),
  the reconcile sweeper (`session-reconcile.sweeper.ts`), the role→grant mapping
  (`media.mappers.ts`).
- 001 audit port: `@repo/shared` `AuditPort` / `AuditEventInput` /
  `MEDIA_ACTIONS`; the API `AuditRecorder` + `media-events.ts` typed constructors.
- 001 RBAC: `@repo/shared` `ROLE_PERMISSIONS` / `Permission` (incl. the reserved
  `session:moderate` granted to no role yet).
- Schema conventions: `packages/database/prisma/schema.prisma`
  (`MediaSession`/`ParticipantMediaState`), `packages/database/src/tenant.ts`
  (`TENANT_OWNED_MODELS`).

---

## Clarify-focus C1 — Concurrent shares: one at a time vs multiple?

**Decision.** **One active share at a time at MVP**, modeled as a **configurable
concurrency policy** (`ScreenShareState.maxConcurrentShares`, default `1`, fed by
env `SCREEN_SHARE_MAX_CONCURRENT`). Contention resolves **deterministically** at
the control plane: a **host-initiated start always takes over** (ends the prior
share, starts the host's, both recorded — host override always wins); a
**non-host authorized start** is resolved by a takeover policy — at MVP it
**replaces** the prior share (both actions recorded) within a single guarded
transaction so the room is never left with two shares. Two concurrent starts
resolve to a **single winner** via a guarded compare-and-set on the active-share
slot; the loser is replaced or refused (`409 ANOTHER_PARTICIPANT_SHARING`) and
recorded. The event model (`ScreenShareEvent` + the active-share pointer) does not
change when the limit is later raised to N>1 — multiple concurrent active shares
become multiple rows with `endedAt IS NULL`, with the same start/stop/takeover
events.

**Rationale.** Feature-specific standing decision ("One active share at a time at
MVP (configurable later); host override always wins"). Articles I/XII: security by
default + deterministic, non-ambiguous state. Making it a stored policy (not a
hard-coded `1`) honors "configurable later" and Article V (avoid rework). The
guarded-CAS takeover mirrors the **proven 004 `MediaModeService` LWW pattern**
(`updateMany where mode = previousMode` then re-read) — the same concurrency
primitive already in the codebase, so no new locking machinery.

**Alternatives considered.** (a) *Hard-code single share* — rejected: violates
"configurable later" and would force a model reshape for N>1. (b) *First-writer-
wins refuse-only* (never replace) — rejected for the host path: the host must be
able to take over (standing decision); kept as the **non-host** option behind the
takeover policy. (c) *Postgres advisory lock per room* — rejected as heavier than
the existing guarded-`updateMany` CAS, which is sufficient for a single-slot
invariant and matches house style.

---

## Clarify-focus C2 — Default share permission per vertical (e.g. education instructor-only)

**Decision.** The **per-vertical default of who may share** is carried from the
meeting's template and applied as the room's **initial** `ScreenShareState`
permission mode, via a new **`TemplateSharePolicyPort`** (owned by feature 011).
Tonight the default `HostOnlySharePolicyAdapter` returns the **safe host-only
default** (`permissionMode = HOST_ONLY`, no per-participant pre-grants). A host's
later explicit change (grant/revoke/general policy) **overrides** the initial
default and is recorded — the template default is an *initial state*, not a hard
lock. Permission modes: `HOST_ONLY` (default), `EXPLICIT_GRANT` (host-only plus
named per-participant grants), `ALL_PARTICIPANTS` (any connected participant may
share — the deliberate, recorded opt-out).

**Rationale.** Feature-specific standing decision ("Per-vertical default share
permission via the template port (→011, stub now)") + the strict build order:
templates are higher-numbered (011), so 005 depends on a **port with a safe
default** and records the seam — exactly how 002/003/004 stubbed higher-numbered
dependencies (`UnlimitedPlanLimitsAdapter`, `UnlimitedRoomCapacityAdapter`,
`UnlimitedMediaCapacityAdapter`). Article II (niche-aware defaults) is satisfied
*through the template*, not hard-coded per-vertical branches. Article I: the
safe default is the most restrictive (host-only); loosening is a recorded host
action.

**Alternatives considered.** (a) *Hard-code education=instructor-only here* —
rejected: that is 011's authorship; would re-litigate niche logic in 005. (b)
*Read `Meeting.layoutMode` (a 002 column) to infer the default* — rejected: layout
mode is the room arrangement, not a sharing policy; conflating them couples 005 to
a 002 column with the wrong semantics. The port is the clean seam.

---

## Clarify-focus C3 — Is shared content captured by recording, and how does that interact with consent (008/012)?

**Decision.** **Governed by features 008 (recording) and 012 (consent) through a
seam, not decided here.** A new **`ShareRecordingPort`** exposes two questions:
*is a recording active for this session?* and *does sharing require a consent gate
right now (and is it satisfied)?* Tonight the default `NoRecordingShareAdapter`
answers **no recording active** and **sharing is not gated on recording consent**
(safe default). This feature **surfaces share state** to the port (so 008 can
capture the share track when present) and **honors the consent gate when the port
reports one applies and is unsatisfied** (it would refuse the start with the
owning feature's reason), but it **never captures or stores the shared content**
and **never blocks sharing on recording-consent grounds on its own**. The
`recordingActive` flag already reserved on the 004 room DTO is the surface 008
will drive; the share read reuses it.

**Rationale.** Feature-specific standing decision ("Whether shared content is
captured by recording is governed by 008 (seam)") + the build-order rule.
Article IV/VIII (consent first) is preserved because the consent gate is honored
through the owning feature (012) rather than re-implemented in 005. The boundary
mirrors the spec's explicit out-of-scope note and the 004 `recordingActive`
reservation.

**Alternatives considered.** (a) *Block sharing until a recording consent is
collected here* — rejected: 005 neither authors consent (012) nor records (008);
implementing a gate here would duplicate and pre-empt the owning features. (b) *No
seam at all (ignore recording)* — rejected: 008 must be able to capture the share
and 012 must be able to interpose a gate without reshaping 005, so the seam is
designed now with a no-op default.

---

## Clarify-focus C4 — Annotation scope when it lands (who can annotate, persistence)?

**Decision.** **Annotation / collaborative overlays are V2 and are NOT built**
(FR-034, SC-014). The share/permission **event model is designed to accommodate**
a later **participant-scoped overlay attached to an active share**, gated on the
media engine's data-channel support, *without reshaping the model*. Concretely:
(i) `ScreenShareEventType` is an open enum to which annotation event types
(`ANNOTATION_STARTED`/`ANNOTATION_CLEARED`/…) can be added additively; (ii) the
`ScreenShareEvent` already carries an `actorAccountId`/`actorGuestId` + the
`activeShareEventId` self-relation (`@relation("ShareEventLineage")`, see
data-model.md) so an overlay event can attach to a specific active `STARTED` share
row by id; (iii) annotation permission will **inherit this
feature's default-deny model** (only authorized presenters/participants per host
control). Specific annotation governance (exactly who may annotate, persistence/
retention) is **deferred to the V2 annotation feature**, which will reuse 005's
permission model and the constitution's retention/audit rules. **No annotation
affordance ships at MVP/V1.**

**Rationale.** Feature-specific standing decision ("Annotation/collaborative
overlays are V2 (gated on engine data-channel) — design the event model to
accommodate, do not build") + the blueprint's explicit phasing. Article V
(workflow over bloat) — shipping a partial annotation surface adds risk without
value; designing the seam now satisfies "design to accommodate, do not build."
Article XII — no half-built annotation behavior ships.

**Alternatives considered.** (a) *Build a minimal laser-pointer/draw now* —
rejected: V2, engine-gated; out of scope. (b) *A separate `AnnotationEvent`
table now* — rejected: premature; the open `ScreenShareEventType` enum + the
active-share link is the accommodation the instruction asks for, with zero V2
schema authored tonight.

---

## Standing-decision Q5 — Boundary with 004 (the room) and dependent features (006/007/008/010)

**Decision.** This feature **extends 004's `MediaModule`** and **reuses** its
`/session` socket.io control channel, role-scoped media credential, room-mode/
spotlight pattern, and per-viewer-layout/pin pattern — adding share-permission
state, the request/grant flow, the one-active-share rule, share spotlight, and
share pinning. The API code lives **inside `apps/api/src/media/`** (new
controllers/services/ports/DTOs alongside 004's; the gateway, `SessionRealtimePort`,
sweeper, and `MediaServerPort` are *extended*, not duplicated). Chat (006),
breakouts (007), recording of shared content (008), and file exchange (010) are
**out of scope**, consumed/extended via their own features; screen share operates
in the **main room** at MVP, and breakout share scoping is 007's when it lands.

**Rationale.** The blueprint dependency (005 depends on 004) and the feature-
specific standing decision ("Extends 004's MediaModule control plane + socket.io
session gateway"). Reusing 004's spotlight (room-mode) and per-viewer-layout
models keeps the audited control surface coherent: **room-level spotlight is
audited** (like room mode), **per-viewer pin is client-only telemetry** (like the
personal layout). Putting the code in `media/` (not a new module) mirrors how 004
itself sat as a cohesive module and avoids a circular import between two modules
sharing the gateway/port.

**Alternatives considered.** (a) *A new `ScreenShareModule` importing
`MediaModule`* — rejected: the gateway and `SessionRealtimePort` are the shared
seam; splitting would force cross-module provider exports and a second registration
of the realtime port. Co-locating in `media/` is simpler and matches the "extends
004" decision. (b) *A brand-new `/share` socket namespace* — rejected: the spec
says reuse 004's real-time control channel; a second namespace doubles handshake/
auth code and the dormant-socket concern the 004 module deliberately avoids.

---

## Standing-decision Q6 — Audit vs telemetry for share actions; the 009/013 seam

**Decision.** **Trust-relevant share actions are audit events**, emitted through
the **existing `AuditRecorder`** (the single recording interface from 001):
`screen_share.started` (with content type), `screen_share.stopped` (with who/what
ended it), `screen_share.requested`, `screen_share.request_granted`,
`screen_share.request_denied`, `screen_share.request_cancelled`,
`screen_share.permission_granted`, `screen_share.permission_revoked`,
`screen_share.policy_changed`, `screen_share.taken_over`,
`screen_share.spotlight_changed`, and the denials
`screen_share.start_denied` / `screen_share.spotlight_denied` /
`screen_share.permission_denied`. The durable,
hash-chained store is **owned by 009**; the session-timeline placement is **owned
by 013** (the `ScreenShareEvent` row carries the timeline data). **Per-viewer
pin/unpin is operational/telemetry, NOT audit** (FR-030). The new action strings
are added to a `SCREEN_SHARE_ACTIONS` catalog in `@repo/shared` and to the
`AuditRecorder` runtime allowlist.

**Rationale.** Blueprint instruction ("Starting/stopping a share is recorded in
the session timeline (feature 009/013)") + Article XIV. Following 004's audit-vs-
telemetry split exactly: authorization decisions + share lifecycle are the trust-
relevant events the audit log exists for; a viewer's personal pin has no trust
value and would bloat the log. Build-order rule: emit through the existing port
now (recorded Article XIV exception from 001 — nothing lost before 009), and
provide timeline data for 013.

**Design note — two records, one source.** A trust-relevant share action writes
**both** (i) a domain `ScreenShareEvent` row (for the 013 timeline + the live
share-state read) **and** (ii) an `AuditRecorder` event (for the 009 audit trail).
The `ScreenShareEvent` write and the audit write happen in the same handler with
the same correlation id; where a state change is involved they share the
transaction (the `AuditRecorder.record(event, tx)` overload already supports
joining the caller's transaction). This mirrors how 004 writes a `MediaSession`
mode change *and* a `media.mode_changed` audit event.

**Alternatives considered.** (a) *Only audit events, no domain
`ScreenShareEvent`* — rejected: 013 needs a queryable per-session timeline of
share actions and the live read needs the current active share/requests; the audit
store is append-only evidence, not the operational read model. (b) *Only a domain
table, no audit* — rejected: Article XIV requires the tamper-evident trail for
trust-relevant actions. Both, from one handler, is the house pattern.

---

## Standing-decision Q7 — Control-plane enforcement of the share-publish right (not just UI)

**Decision.** The **right to publish a *screen-share* track is enforced at the
control plane** and is a **separately-authorized capability** layered on 004's
admission-gated, role-scoped media credential. Mechanism: the base 004 media
credential already grants `canPublish` (camera/mic) for host/participant; this
feature adds a **`canPublishScreenShare`** grant computed **only when the control
plane has authorized that identity to share at that moment** (host-always, or an
active per-participant grant / `ALL_PARTICIPANTS` policy). The grant is applied at
**share-start**: `POST /session/:meetingId/share/start` verifies share authorization
server-side, then **re-mints / augments the media credential** with the
screen-share publish capability scoped to that room, and only then does the client
publish the `getDisplayMedia` track. An identity the control plane has not
authorized receives **no** screen-share publish grant, so a client trick cannot
publish a share track (the SFU rejects an unsourced/ungranted publish); the
attempt is refused (`403 SHARE_NOT_PERMITTED`) and recorded.

**Rationale.** Articles I/VI — default-deny enforced at the authorization layer,
not the client, exactly as 004 did for the base media credential and 001 for RBAC.
A UI-only restriction is trivially bypassable and insufficient for regulated
customers. LiveKit's grant model supports a per-source publish capability
(`canPublishSources` / the screen-share source), so the publish right is expressed
in the token grant — the same `MediaServerPort`/`grantForRole` projection point
extended, so no caller can over-grant.

**Implementation detail.** The single role→grant mapping in `media-server.port.ts`
(`grantForRole`) is extended to take an explicit `canPublishScreenShare` input
(default `false`), so the base credential mint (004) keeps screen-share **off** and
**only** the share-start path mints with it `true`. This keeps the "one place a
role becomes a grant" invariant (R7 from 004) intact and makes "no share publish
unless authorized" structural.

**Alternatives considered.** (a) *Grant screen-share publish on the base
credential to anyone who can publish camera* — rejected: that is exactly the
default-deny violation the spec forbids (any participant could publish a share). (b)
*Enforce only in the UI / by convention* — rejected: bypassable; fails SC-002's
client-bypass test. (c) *A second, share-only token endpoint* — folded into
share-start (re-mint with the augmented grant) to avoid a second credential
lifecycle; the share-start response returns the augmented `mediaToken`.

---

## Integration pattern — the one-active-share / takeover algorithm

**Decision.** The active share is a pointer to the current `ScreenShareEvent` of
type `STARTED` with `endedAt IS NULL` (or an `activeShareEventId` column on
`ScreenShareState`). `startShare` runs in a transaction:

1. Verify share authorization (default-deny) for the caller's resolved identity.
2. Read the current active share (if any).
3. If none → create the active share (`STARTED`), set the pointer.
4. If one exists and the **caller is the host** → end the prior (`STOPPED` by
   takeover) + create the new (`STARTED`/`TAKEN_OVER`) atomically (host wins).
5. If one exists and the caller is a **non-host authorized** participant → per
   the takeover policy: at MVP **replace** (end prior + start new, both recorded)
   — or, if the policy is `refuse`, throw `409 ANOTHER_PARTICIPANT_SHARING`.
6. The pointer set is a guarded compare-and-set (`updateMany where
   activeShareEventId = <prior or null>`); a losing concurrent writer re-reads and
   converges (the 004 LWW pattern) — a single winner, both actions recorded.

`stopShare` ends the active share (`STOPPED`), clears the pointer, idempotent
(already-stopped → no-op). `recordingActive`-style state is untouched.

**Rationale.** Article XII (deterministic, never two shares). Reuses the 004
guarded-`updateMany` CAS — no new locking. The pointer-as-CAS-target makes the
single-slot invariant a database-guarded fact, not a race.

---

## Integration pattern — presenter spotlight (host-authoritative)

**Decision.** Spotlight is a **room-level, host-authoritative** control stored on
`ScreenShareState.spotlightParticipantId` (nullable), set via
`POST /session/:meetingId/share/spotlight`, implemented by a
`ScreenShareSpotlightService` that **mirrors `MediaModeService` exactly**: token
verified in-handler → must resolve to a host (else `403 SHARE_SPOTLIGHT_DENIED` +
recorded `screen_share.spotlight_denied`, default-deny); a permitted change is a
guarded compare-and-set (LWW; previous→new), recorded
`screen_share.spotlight_changed`, and broadcast via the gateway. A room policy
`autoSpotlightOnShare` (env `SCREEN_SHARE_AUTO_SPOTLIGHT`) raises the presenter to
spotlight on share-start when enabled. When the spotlighted presenter's share
ends, the spotlight resolves sensibly (cleared) consistently for all (FR-020).
Spotlight composes with the 004 room **mode** without contradiction (mode is the
arrangement; spotlight is the emphasis within it).

**Rationale.** Spec ("Spotlight is a host-authoritative room-level control,
consistent with feature 004's room-mode model"). Reusing the `MediaModeService`
LWW + audit + broadcast shape keeps the audited control surface uniform and
minimizes new code.

**Alternatives considered.** (a) *Spotlight as a 004 `MediaRoomMode` value* —
rejected: spotlight targets a *participant* and coexists with any mode; it is not
a mode. (b) *Per-viewer spotlight* — that is **pinning** (US5), a separate
client-only control; spotlight is room-level by definition.

---

## Integration pattern — per-viewer pinning (client-only, no audit)

**Decision.** Pinning is a **purely client-side, per-viewer** preference (which
tile/share the viewer keeps in focus), held in client state in `use-livekit-room`/
the room component — **no server state, no endpoint, no audit** (FR-021/FR-030).
A personal pin **takes precedence over the room spotlight for that viewer only**
until they unpin; it affects no one else. When the pinned content ends (share
stops), the pin clears and the view returns to default. This mirrors 004's
**per-viewer personal layout / active-speaker** handling, which is likewise
client-only.

**Rationale.** Spec ("pinning is a personal, per-viewer choice … operational/
telemetry only … consistent with feature 004's personal-layout model") +
Article IX (don't persist non-trust-relevant per-viewer preferences) + FR-030
(per-viewer pin is not an audit event). No DB, no API surface — the lowest-risk
slice (P3).

**Alternatives considered.** (a) *Persist the pin server-side per viewer* —
rejected: needless PII/state, violates minimization, and the spec marks it
telemetry-only. (b) *Emit pin telemetry through `TelemetryPort`* — optional and
deferred; pinning has no operational signal worth a backbone call tonight, so it
stays purely local (the door is open to add a PII-free counter later without a
model change).

---

## Integration pattern — phantom-share cleanup on presenter drop

**Decision.** Extend the existing 004 `session-reconcile.sweeper`: when a
participant row is reconciled to `DISCONNECTED` (or on a clean `leave`), if that
identity is the **presenter of the active share**, the sweeper/leave path **ends
the active share** (`STOPPED`, reason `presenter_disconnected`), clears the
pointer, and emits the `screen_share.stopped` record + `share_stopped` push — so
other participants never see a frozen phantom share (FR-026/SC-011). On reconnect
within the 004 window the share is restored only if still applicable (the spec's
"restored if still applicable, or cleanly ended"); the safe default is **cleanly
ended** and the participant may start a new share.

**Rationale.** Article X (server-authoritative, idempotent reconciliation) +
SC-011. Reuses the 004 sweeper rather than adding a second scheduler. The drop is
already detected by 004; 005 only adds the share-clearing consequence.

**Alternatives considered.** (a) *Hold the share through the reconnect window and
auto-restore* — partially adopted: "restore if still applicable" is allowed, but
the **safe default is end** to avoid a frozen track; auto-restore is a refinement
that does not change the model. (b) *A dedicated share-timeout sweeper* —
rejected: duplicates the 004 sweeper's claim/`updateMany` mechanics.

---

## Stack/library confirmations (blueprint §1)

- **Screen capture**: browser `navigator.mediaDevices.getDisplayMedia()` (full
  screen / window / tab is the OS/browser picker — no app code chooses the source
  type; the chosen track's `displaySurface` setting reports screen|window|tab,
  which the client sends as the `contentType` on share-start). Wrapped in the
  existing mockable `apps/web/src/lib/livekit.ts` boundary so tests never open a
  real capture.
- **Share track publish**: `livekit-client` `localParticipant.publishTrack` with
  the screen-share source (or `setScreenShareEnabled`), added to `lib/livekit.ts`.
  Not via TanStack Query (media transport, Article XIX applies to the API client).
- **Publish grant**: `livekit-server-sdk` `AccessToken` grant supports a screen-
  share source publish capability — expressed in the same `grantForRole`
  projection extended with `canPublishScreenShare` (server-side only, no live
  connect in dev/test — `serverUrl` null).
- **Control transport**: the existing `/session` socket.io gateway (push-only) +
  `SessionRealtimePort`; the REST writes are the authority, the socket re-emits
  committed deltas, exactly as 004.
- **Validation/contract/i18n/tests**: class-validator DTOs + global ValidationPipe;
  `@nestjs/swagger` → OpenAPI 3.1 → `@repo/api-client`; react-i18next en+hi;
  Vitest + MSW + the mocked `lib/livekit` boundary. No new dependency.

---

## Output

All clarify-focus items (C1–C4), the feature-specific standing-decision questions
(C5–C7), and the integration patterns are resolved with safe, build-order-
respecting seams. Proceed to Phase 1 (data-model.md, contracts/, quickstart.md).
