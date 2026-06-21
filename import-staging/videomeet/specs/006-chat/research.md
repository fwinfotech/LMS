# Phase 0 — Research: Chat & Message History (feature 006)

**Branch**: `006-chat` | **Date**: 2026-06-12 | **Spec**: [spec.md](./spec.md)

This document resolves every `/speckit.clarify` focus item for 006 (C1–C4 below,
already recorded in `spec.md` §Clarifications) **plus** the feature-specific
standing-decision questions and the integration patterns the plan depends on
(C5–C12). Each decision follows the format **Decision / Rationale / Alternatives**.
Nothing here re-opens a spec clarification; this expands the *technical* basis for
the plan. All decisions respect the strict numeric build order (001→019): any
capability owned by a higher-numbered feature is consumed through a port with a
safe default and recorded under "Deferred dependencies" in [plan.md](./plan.md).

---

## R1 — Module placement: a new `ChatModule`, reusing 004's gateway/seams

**Decision.** Chat is a **new module** at `apps/api/src/chat/` (its own
controllers, services, ports, DTOs, mappers, and a **dedicated retention
sweeper**), but it **reuses** feature 004's established seams rather than
duplicating them: the `/session` socket.io gateway and `SessionRealtimePort`
(extended with chat push methods, exactly as 005 added share events), the
`AuditRecorder` port (Article XIV), the public **token-verified-in-handler**
pattern for participant/guest surfaces (the 004/005 `@Public()` controller shape,
never `@OrgScoped` for participant surfaces), the `TenantPrismaService` /
`@OrgScoped` + `@RequirePermission` pattern for the **compliance export** staff
surface, and the `MediaSession`/`ParticipantMediaState` roster + identity context
(004) to resolve the actor and the role-pair matrix.

**Rationale.** 005 *extended* `MediaModule` because the share capability is welded
to the media credential (the share-track publish grant rides the same LiveKit
token). Chat has **no such coupling** — it never touches the media credential, it
is a distinct text-channel concern with its own retention job and export surface,
and the spec frames it as "an addition layered on the room." A separate module
keeps the audited control surface coherent and the retention sweeper isolated,
mirroring how 003 (`LobbyModule`) and 004 (`MediaModule`) are sibling modules that
share `AuthModule`/`RbacModule`/the audit port. The gateway is the one place we
*do* reuse 004 directly, because the established realtime pattern in this repo is
**one socket.io gateway per `/session` namespace with rooms**, and the spec's
"dedicated chat namespace" is satisfied by chat-scoped socket rooms + chat event
names on that gateway (see R8).

**Alternatives considered.**
- *Extend `MediaModule` (the 005 approach).* Rejected: chat is not media-coupled;
  folding a retention sweeper + export + 4 new ports into `MediaModule` would
  bloat it and blur the audit-vs-history split.
- *A brand-new second socket.io gateway on a literal `/chat` namespace.* Rejected
  for MVP: a second gateway means a second dormant socket.io server per app
  (handle/timer accumulation the 004 module-note explicitly avoids), a second
  handshake-auth path to maintain, and no behavioral benefit — the spec requires
  only that chat is delivered in real time to entitled participants with a
  REST-authoritative fallback, which chat-scoped rooms on the existing gateway
  deliver. Recorded as a possible future split if chat traffic warrants its own
  socket server.

---

## R2 — C1: the private-message role-pair matrix (default-deny), enforced server-side

**Decision.** Private messaging is permitted for **host↔assistant** (always),
**host↔participant** and **assistant↔participant** (per the host's room policy),
and **participant↔participant is DENIED by default**. The matrix is evaluated
**server-side at the authorization layer** on every send, from (a) the sender's
resolved room role and (b) the recipient's resolved room role and (c) the room's
`ChatPolicy` toggles. Roles are resolved from the 004 roster
(`ParticipantMediaState.participantRole` + the host-token signal) mapped to the
chat role space `HOST | ASSISTANT | PARTICIPANT`. A forbidden send returns `403
PRIVATE_NOT_PERMITTED` and is **recorded** (`chat.private_denied`); nothing is
delivered. (Spec C1, FR-008/FR-009/FR-011, SC-004.)

**Role mapping.** 004's `MediaParticipantRole` is `HOST | PARTICIPANT |
OBSERVER`. For chat we map: a **host token** ⇒ `HOST`; a member participant whose
org role is `ASSISTANT` (or who joined with the `OBSERVER` media role as staff) ⇒
`ASSISTANT`; everyone else (guest, member `PARTICIPANT`) ⇒ `PARTICIPANT`. The
authoritative source of "is this party staff/assistant" is the same membership/
host-token signal 004 already resolves; chat does not introduce a new role model
(feature 001 owns roles). The mapping is centralized in one `chatRoleOf()` helper
so the matrix has a single evaluation point.

**Rationale.** Feature-specific standing decision + Articles I/VI. Arbitrary
participant↔participant DMs in a regulated session are a confidentiality/
safeguarding risk; gating client↔client behind host policy (off by default) keeps
the host in control. Server-side evaluation mirrors how 001/004/005 enforce
authorization at the control plane, not the client — a manipulated client that
addresses a forbidden recipient is refused server-side (Edge Cases; the matrix is
"default-deny at the authorization layer, not the UI").

**Alternatives considered.**
- *Client-side filtering of who-can-DM-whom.* Rejected: trivially bypassable;
  violates default-deny (Article VI) and the spec's explicit server-side
  enforcement requirement.
- *A free-form per-pair ACL table.* Rejected as over-engineering for MVP: the
  matrix is three toggles (host↔participant on/off, assistant↔participant on/off;
  host↔assistant always on; participant↔participant always off). Modeled as boolean
  columns on `ChatPolicy`; an ACL can attach later without reshaping messages.

---

## R3 — C2: retention default + tombstone-not-erase + server-authoritative schedule

**Decision.** Deletion is a **TOMBSTONE** for **both** scheduled retention expiry
**and** moderation/admin deletion: the message **body and any file reference are
cleared** while the **row + metadata** (author, timestamp, scope, recipients,
deletion actor/reason) are **retained**. Even an admin "hard" deletion tombstones —
the record that a message existed is never physically erased (FR-018, SC-009).
Retention is enforced by a **new server-side scheduled sweeper** (`@nestjs/schedule`
`@Cron`, every minute, claiming due rows with `FOR UPDATE SKIP LOCKED`, guarded
`updateMany` so each message is tombstoned **exactly once** under a double/overlapping
tick — Article X), keyed to a per-message `retentionDueAt` computed from the
**organization's configured retention policy value** consumed via the
`RetentionPolicyPort` (owned by 014) with a **safe default**: `retain until the
meeting ends + an org default window` (env `CHAT_RETENTION_DEFAULT_DAYS`). A
**legal-hold override** flag supplied via the same port **suppresses** deletion for
the affected session (FR-019). Each retention deletion is **recorded**
(`chat.retention_deleted`, actor `SYSTEM`).

**`retentionDueAt` computation.** On message create we store `retentionDueAt =
null` (the meeting may still be live; the window is "meeting-end + N"). When the
`MediaSession`/meeting ends, a due-time is assigned (`endedAt + window`). Practically
the sweeper computes due rows by joining `ChatMessage` → its `ChatChannel` → the
`MediaSession.endedAt`; a message is **due** when `endedAt IS NOT NULL AND now ≥
endedAt + window AND NOT legalHold AND deletedAt IS NULL`. This keeps a long-running
meeting's chat from being tombstoned prematurely (Edge Cases) and makes the job
idempotent and bucketed by due-time. The window value comes from the port (014)
per data class `chat`; absent a configured value the env default applies.

**Rationale.** Feature-specific standing decision + the explicit clarify-focus note
+ Articles IX (retention by policy, defined deletion path, legal hold overrides and
is audited), X (server-authoritative, idempotent, bucketed firing; missed tick is an
incident), and XIV (the tamper-evident record that a message existed must survive
content removal). Consuming the policy *value* from 014 via a port with a safe
default honors the strict build order — this feature owns *enforcement*, 014 owns
the *value*. The sweeper mirrors 004's `SessionReconcileSweeper` (same `@Cron` +
`FOR UPDATE SKIP LOCKED` + guarded `updateMany` + per-run heartbeat log) so the
operational shape is already proven in this repo.

**Alternatives considered.**
- *BullMQ delayed jobs per message.* Deferred (stack reference: "escalating to
  BullMQ + Redis … when scale demands"). The `@nestjs/schedule` + `SKIP LOCKED`
  sweep is the repo's standing scheduler choice and is sufficient for MVP; the
  due-time bucketing means we never enumerate per-message timers.
- *Hard delete (physical row removal) on retention.* Rejected — violates the
  tombstone invariant (Articles IX/XIV); the audit trail must prove a message
  existed even after content removal.
- *Store the full retention policy in chat.* Rejected — 014 owns the value;
  duplicating it would drift. Chat reads it through the port at sweep time.

---

## R4 — C3: compliance export includes private messages, gated to a compliance role

**Decision.** Export is a **compliance artifact** listing, per message, **author,
timestamp, scope (room | announcement | private), and recipient scope** — including
tombstoned messages shown as **deleted** with their metadata (no body/file content
for tombstoned rows) — produced **only** by a **permitted compliance role** (Admin /
Owner / read-only Auditor / compliance officer; default-deny for everyone else) and
**recorded** (`chat.exported`, in-handler after the RBAC guard passes; a **denied**
attempt is captured by the `@RequirePermission('chat:export')` guard's standard
`access.denied` event — the feature-001/002 convention — because the guard
short-circuits before the handler, so there is no in-handler path to emit a
chat-specific `*_denied` event). The export
**includes private-message bodies with their parties identified** because a
compliance record must be complete, but this exposure is **available only to the
permitted compliance role**, never to ordinary participants, enforced server-side.
The artifact is **composed for the evidence pack via the 009 audit seam** (FR-022/
FR-023, SC-011). The export endpoint is the **staff/admin surface** —
`@OrgScoped` + `@RequirePermission('chat:export')` (a new permission added to the
001 RBAC catalog under this feature, mapped to Owner/Admin/Auditor) — distinct from
the participant chat surfaces (which are `@Public()` token-in-handler).

**Rationale.** Feature-specific standing decision + Articles IV/VI/XIV. A compliance
export that omitted private messages could not answer a dispute, so completeness is
required; but private content is sensitive (Article IV) and default-deny (VI), so
export is gated to a compliance role and the *access* is itself audited. The Auditor
role is strictly read-only (Article VI), which fits an export (a read). Tying the
artifact to 009's evidence pack follows the blueprint and the audit-seam pattern of
003–005.

**Alternatives considered.**
- *Export excludes private bodies.* Rejected — incomplete compliance record; the
  spec explicitly requires private inclusion for the permitted role.
- *Any host can export.* Rejected — export exposes cross-party private content;
  least-privilege (VI) restricts it to compliance roles, not session-running hosts.
- *Export as a participant `@Public()` surface.* Rejected — it must be RBAC-gated
  to a compliance role, so it is the org-scoped staff surface (the 004 staff-read
  shape), not the token-in-handler participant shape.

---

## R5 — C4: moderation is manual only at MVP/V1; assisted moderation is V2 (not built)

**Decision.** Moderation is **manual** — a permitted role (host; assistant/admin per
policy; a participant for their **own** message if policy permits) deletes a message,
which **tombstones** it (R3) and is **recorded** (`chat.message_deleted`; a
non-permitted attempt → `chat.delete_denied`). **Assisted/automated moderation**
(profanity/PII detection, auto-redaction) is **deferred to V2 and not built**
(FR-020/FR-021, SC-010/SC-016). The message/moderation/record model is **designed to
accommodate** an assisted layer later without reshaping it (FR-031): a moderation
deletion carries a `deletionReason` and a `deletedByActor`, and a future automated
actor is just another `actorType`/reason — no schema reshape.

**Rationale.** Blueprint phasing + Article V (workflow over bloat — a half-built
auto-moderation surface adds risk without value) + Article XII (no ambiguous/partial
automated behavior ships). Manual deletion already satisfies the explicit scope item
and the trust requirement (every deletion tombstoned + recorded); assisted detection
involves model/PII-handling decisions better made deliberately in V2.

**Alternatives considered.** Shipping a banned-word list now — rejected (V2; out of
scope; would couple chat to a detection engine prematurely).

---

## R6 — C5: file links reference files owned by 010, via a `FileLinkPort` (stub)

**Decision.** A message may carry a **reference** to a file owned by feature 010 —
chat stores **only the reference** (a `fileRef` opaque id/URI on the message), never
uploading, hosting, storing, or previewing content. Whether a recipient may open the
referenced file is resolved through a **`FileLinkPort`** (owned by 010; **stubbed
now**), default-deny at the file owner — a chat link confers **no** access the
recipient does not already hold. The safe default adapter
(`UnavailableFileLinkAdapter`) reports the reference as **renderable but not
access-resolved** (the link is shown as a reference; access resolution attaches when
010 lands), and never grants access. A **tombstoned** message clears its `fileRef`
(the reference is content). (FR-013, SC-007.)

**Rationale.** Feature-specific standing decision + strict build order (010 is
higher-numbered) + Articles VI/VII (a chat link must not bypass the file owner's
access control). The port mirrors how 005 stubbed 008/012 via `ShareRecordingPort`
and how 002–004 stubbed higher-numbered dependencies with safe defaults.

**Alternatives considered.** Embedding file metadata/preview in chat — rejected
(that is 010's domain; would duplicate access control and risk a leak path). Storing
the file bytes — explicitly out of scope.

---

## R7 — Realtime: chat-scoped rooms + REST-authoritative history fallback

**Decision.** Chat is delivered over the **existing `/session` socket.io gateway**
(env-gated by `SESSION_REALTIME_ENABLED`, the 004 switch) using **chat-scoped socket
rooms** and **chat event names**: a **room channel** broadcast (`chat:message`), an
**announcement** broadcast (`chat:announcement`), **private** delivery to the two
parties only (`chat:private` — emitted to per-identity socket rooms, never the whole
room), a **control-state** delta (`chat:state` — pin/policy), and a **deletion**
delta (`chat:deleted` — tombstone). A message is **authoritative only once authorized
and persisted server-side**; the socket frame is a fast path. A connected participant
can always **retrieve history authoritatively over REST** (`GET
/session/:meetingId/chat?...`), so no message is lost when the live channel is briefly
unavailable; on reconnect the client refetches and reconciles by message id (no
duplicate/loss). This is the **push-only** discipline 004/005 use: the gateway
carries no chat mutations — every send/delete/pin is a **REST endpoint** that commits
and then re-emits the committed delta. The `SessionRealtimePort` + `MediaGateway` +
`NoopSessionRealtimeAdapter` are **extended** with the chat push methods (mirroring
the 005 share-event extension); tests bind a recording adapter and never open a
socket.

**Per-identity private delivery.** The gateway already joins `session:<meetingId>`
(whole room) and `session:<meetingId>:staff` (staff). For private messages we add a
**per-identity room** `session:<meetingId>:id:<resolvedIdentityKey>` that each socket
joins for its own identity on handshake; a private message is emitted only to the
sender's and recipient's identity rooms, so a non-party never receives the frame
(server-side scope, not client filtering — FR-008/SC-005).

**Rationale.** Feature-specific standing decision ("Realtime over a chat namespace on
the socket.io gateway (reuse 004/003 gateway pattern, env-gated, REST-authoritative
fallback)") + Articles X/XIII. The server is the authoritative plane; the socket is a
fast path. Reusing the gateway avoids a second socket server (R1). REST-authoritative
history is the source of truth (FR-002, SC-002).

**Alternatives considered.** Socket-authoritative delivery (the frame *is* the send)
— rejected: a lost frame would be a lost message, contradicting server-authoritative
(Article X) and the spec's "sent = persisted" rule.

---

## R8 — C7: audit vs history, and the 009/013 seam

**Decision.** **Trust-relevant chat actions are audit events**, emitted through the
existing `AuditRecorder` (`AuditPort`): announcement posted + **denied** attempt,
private send + **denied** attempt (scope/parties — **never** the body to non-parties),
private-policy change, pin/unpin/replace, moderation deletion + **denied** attempt,
scheduled retention deletion, and export + **denied** attempt. **Ordinary room
messaging is retained as chat HISTORY (subject to retention), NOT as audit** — an
ordinary room message being posted is *not* an audit event (FR-027). The durable,
hash-chained, tamper-evident store is **owned by 009**; until it lands events flow
through the same port (the recorded Article XIV exception from 001) so none is lost.
A new **`CHAT_ACTIONS`** catalog is added to `packages/shared/src/audit.ts` and the
recorder's `KNOWN_ACTIONS` allowlist, exactly as `SCREEN_SHARE_ACTIONS` was. The
`ChatMessage` / `ChatModerationEvent` rows carry the data **013** needs to place chat
actions on the session timeline (actor, target, action, scope, before/after,
timestamp, correlationId).

**Audit-vs-history boundary (precise).** Recorded as **audit**: authorization
decisions (announce-denied, private-denied, delete-denied — emitted in-handler as
`chat.*_denied`; **and the export denial, captured by the RBAC guard's standard
`access.denied` event** rather than a chat-specific code, since the export is the
only chat surface gated at the `@RequirePermission` guard, the feature-001/002
convention) and lifecycle/compliance actions (announcement, private send
*fact/scope*, policy change, pin/unpin, deletion, retention deletion, export
success `chat.exported`). Retained as **history** only:
ordinary room messages and the *content* of any message (history is governed by
retention; audit is the tamper-evident trail). A private send is audited for its
**fact and scope** (parties), not its body — the body lives in history under the
parties' visibility + the compliance-export gate.

**Rationale.** Blueprint instruction + Article XIV + the 004 audit-vs-operational
split (C8 there) and 005 audit-vs-telemetry split (C... there). Auditing every
ordinary message would bloat the tamper-evident log; ordinary messages are *history*.

**Alternatives considered.** Auditing every message — rejected (log bloat; the
constitution scopes audit to security/compliance-relevant events). Not auditing the
private *fact* — rejected (the fact/scope of a private exchange is trust-relevant and
must be provable).

---

## R9 — Announcements, pinning, canned messages, compliance prompts (FR-005/7/14/15)

**Decision.**
- **Announcement** = a `ChatMessage` with `scope = ANNOUNCEMENT`, broadcast to the
  whole room, visually distinct, included in history. Authorization: the room's
  `ChatPolicy.announceMode` (default-deny baseline **host-only**; a template/host
  policy may widen it) — a non-permitted attempt → `403 ANNOUNCE_NOT_PERMITTED` +
  `chat.announce_denied`. The per-vertical default of *who may announce* is read
  through the **`TemplateChatPolicyPort`** (011 seam) with the safe **host-only**
  default (FR-007).
- **Pinning** = a room-level `ChatPolicy.pinnedMessageId` (LWW, host-authoritative,
  mirrors 004's room-mode/005's spotlight pattern). Pin/unpin/replace are **recorded
  control actions** (`chat.pinned` / `chat.unpinned`) carrying before/after; a pin
  whose target is later tombstoned is **cleared** (FR-014). A non-permitted pin →
  `403 PIN_NOT_PERMITTED` + recorded.
- **Canned messages & compliance prompts** = org-/template-supplied, vertical-aware,
  read through the **`TemplateChatPolicyPort`** (011/012 seam). Sending one is an
  **ordinary recorded message** whose *content* comes from the seam; this feature
  **surfaces and records** the prompt — it does **not** capture consent (012 owns
  acceptance, FR-015, C8). Absent any supplied set, **safe defaults** apply (no canned
  set / no preloaded prompts; pinning available to the host) without error.

**Rationale.** Articles II/V (niche-aware productivity) + the spec's FR-005/7/14/15
and US2/US4. Pin/policy are room-level host-authoritative state resolved
last-write-wins, exactly like 004's mode and 005's spotlight, so concurrent co-host
changes are deterministic (FR-028).

**Alternatives considered.** A separate `PinnedMessage` table (the 005 plan-prompt
shape) — collapsed into `ChatPolicy.pinnedMessageId` because the spec scopes pinning
to **one** room-level pinned message (LWW), so a single FK column is simpler and
matches the room-mode pattern; the column is nullable and the pin/unpin events live
in the append-only `ChatModerationEvent`/audit trail for history. (If multi-pin is
ever needed it attaches as a table without reshaping `ChatMessage`.)

---

## R10 — Identity & actor resolution, tenant scoping (FR-024/FR-025)

**Decision.** Every message and action is attributed to the **resolved identity**
(member `acct:<id>` or guest `guest:<id>`, feature 001) — resolved from the same
`guest_session`/`meeting_host` token verified in-handler as 004/005, scoped by the
token's `org` claim against the **raw `PrismaClient`** for participant surfaces (the
004 split: guests have no `@OrgScoped` request), and the request-scoped
`TenantPrismaService` for the `@OrgScoped` compliance-export staff surface. Scheduled
retention deletion is attributed to **`SYSTEM`**. Every chat row (`ChatChannel`,
`ChatPolicy`, `ChatMessage`, `ChatMessageRecipient`, `ChatModerationEvent`) is
**tenant-scoped** (`organizationId`) and added to `TENANT_OWNED_MODELS` so the tenant
client auto-scopes them (Article VII). A cross-org/cross-meeting access attempt is
`404 NOT_FOUND` (indistinguishable — the 004/005 pattern).

**Rationale.** Articles VI/VII + FR-024/FR-025/SC-014; identical to the 004/005
identity + tenant-isolation approach (consumed seams, not redefined).

**Alternatives considered.** A new chat-specific identity model — rejected (001 owns
identity; chat reuses the resolved-identity-key shape `ParticipantMediaState` already
uses).

---

## R11 — Message validation, length, content discipline (FR-004)

**Decision.** A message is **plain text** plus an optional **file reference** (R6).
Empty (after trim) or over-length messages are **rejected** with `400
VALIDATION_FAILED` / a clear reason and **nothing is posted or recorded as a
message** (FR-004). Max length is env-configured (`CHAT_MESSAGE_MAX_CHARS`, default
4000). No arbitrary inline binary/embeds are accepted. **No message editing** — a
correction is a new message; removal is tombstoned (append-friendly history, C9).
Validation is at the boundary via class-validator DTOs (global ValidationPipe
whitelist + forbidNonWhitelisted) for HTTP; the socket carries no mutations so there
is no socket-payload write path to validate.

**Rationale.** FR-004 + Article XVII (boundary validation) + Article XIV spirit (no
silently-altered content — editing excluded). Mirrors the 005 DTO discipline.

**Alternatives considered.** Rich text / markdown rendering — out of scope for MVP/V1
(reactions/threads/embeds excluded, C9).

---

## R12 — Accessibility & i18n (FR-029/FR-030)

**Decision.** Chat surfaces (compose, room/announcement/private tabs, pin, canned
messages, compliance prompts, moderation, export affordance) are **keyboard-operable**;
new messages/announcements are surfaced to assistive technology via an **accessible
live region** (`aria-live="polite"` for room, `assertive` for announcements);
message **scope** (room/announcement/private) carries a **non-color cue** (icon +
text label, not color alone); focus is managed so a screen-reader user can read and
compose. All participant-facing strings are **i18n keys (en + hi)** via
react-i18next, niche-aware via the template/i18n seam. (WCAG 2.2 AA — FR-030/SC-015.)

**Rationale.** Constitution cross-cutting requirements + FR-029/FR-030; mirrors the
005 accessibility approach (non-color cue + live region + keyboard).

**Alternatives considered.** Color-only scope distinction — rejected (fails WCAG; the
spec mandates a non-color cue).

---

## R13 — Frontend data flow (TanStack Query for history + control; socket for live)

**Decision.** The web chat panel uses **TanStack Query v5** over the generated
`@repo/api-client` for **history reads and all control/send/delete/pin endpoints**
(Article XIX — no bespoke fetch), and the **existing session socket hook**
(`use-session-socket.ts`, extended) for **live deltas** that **invalidate the chat
query cache** (the 005 pattern — the socket is a cache-invalidation signal, the REST
read is the truth). Admin canned-message config (if surfaced) uses RHF + Zod. HTTP is
mocked with **MSW** generated from the OpenAPI contract (Article XX); no live socket
in tests. A new `use-chat.ts` hook owns the chat queries/mutations; `room.tsx` gains
the chat panel; `apps/admin` gains a read-only compliance **export** affordance on the
session view.

**Rationale.** Stack reference + Articles XIX/XX; identical to the 005 web data flow
(control over TanStack Query, live over the session socket invalidating the cache).

**Alternatives considered.** A bespoke chat websocket client owning history —
rejected (clients never own chat-history truth, FR-002/FR-028; and Article XIX bans
bespoke fetch layers).

---

## R14 — Migration ordering (Article XVI)

**Decision.** One **additive** Prisma migration creates the chat models + enums.
Because `ChatChannel` has a 1:1 FK to `MediaSession` (004) and `ChatMessage` /
`ChatModerationEvent` reuse the `AuditActorType` enum (001), the migration's
timestamp prefix MUST sort **after** 005's `20260611150603_screen_share` so a clean
`prisma migrate deploy` applies them in dependency order (the exact ordering pitfall
the 005 plan recorded). It will be filed dated **2026-06-12** (e.g.
`2026061210xxxx_chat`). No non-declarative SQL is required for 006 (append-only
enforcement on the audit store is 009's; `ChatMessage`/`ChatModerationEvent` are
append-friendly by service convention now — body cleared on tombstone, rows never
deleted — hardened by 009 later).

**Rationale.** Article XVI + the recorded 005 migration-ordering lesson (a migration
that FKs a later-built table must sort after it for a fresh `migrate deploy`).

**Alternatives considered.** None — this is a hard ordering constraint.

---

## Resolved unknowns summary

| Clarify-focus / question | Resolution | FR/SC |
|---|---|---|
| C1 private-message matrix | host↔assistant always; host↔participant & assistant↔participant per host policy; participant↔participant denied by default; server-side | FR-008/9/11, SC-004 |
| C2 retention default + delete semantics | tombstone (both retention + moderation); server-authoritative idempotent sweeper; default "meeting-end + org window"; legal-hold suppresses; via 014 port | FR-016/17/18/19, SC-008/9 |
| C3 export private + who | compliance artifact incl. private (parties identified); Admin/Owner/Auditor only; recorded; evidence-pack via 009 | FR-022/23, SC-011 |
| C4 moderation manual/assisted | manual only at MVP/V1; assisted = V2 not built; model accommodates later | FR-020/21/31, SC-010/16 |
| C5 file links vs 010 | reference only via FileLinkPort (stub); no content; tombstone clears fileRef | FR-013, SC-007 |
| C6 realtime + 004 boundary | chat-scoped rooms + events on the existing `/session` gateway; REST-authoritative fallback; extends 004's room/seams | FR-002/28, SC-002/13 |
| C7 audit vs history + 009/013 | trust-relevant actions audited via AuditPort; ordinary messages = history; CHAT_ACTIONS catalog; timeline data for 013 | FR-026/27, SC-012 |
| C8 consent prompts vs 012 | chat surfaces+records the prompt; 012 owns acceptance | FR-015 |
| C9 excluded features | no persistent inbox; no reactions/threads/typing/receipts/edit/embeds; correction = new message | Out of Scope, FR-004, SC-16 |
| R1 module placement | new ChatModule; reuse 004 gateway/seams + audit port + tenant client | — |
| R3/R14 retention sweeper + migration ordering | new @nestjs/schedule sweeper (SKIP LOCKED, idempotent); migration sorts after 005 | Article X/XVI |

**Output**: all clarify-focus items resolved; integration patterns and the module/
schedule/migration decisions recorded. Proceed to Phase 1.
