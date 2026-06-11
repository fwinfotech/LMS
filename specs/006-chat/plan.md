# Implementation Plan: Chat & Message History

**Branch**: `006-chat` | **Date**: 2026-06-12 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/006-chat/spec.md`

## Summary

Feature 006 gives the live room (004) a **text channel** with compliance-aware
controls: **in-meeting room chat** with server-authoritative message history,
**host-only announcements** (default-deny on who may announce), **private messages**
governed by a default-deny **role-pair matrix** (host↔assistant always; host↔
participant & assistant↔participant per host policy; **participant↔participant
denied**), **contextual panels by role**, host **pinned instructions**, one-click
**canned messages** + preloaded **compliance prompts**, **file-link references**
(files owned by 010), **server-authoritative retention** that **tombstones**
messages on schedule, manual **moderation** (also tombstoning), and a **compliance
export**. Every trust-relevant action is **recorded**, and the **tombstone-not-erase
invariant** is load-bearing: a deletion (retention *or* moderation, including an
admin "hard" delete) clears the body/file reference but **never** erases the record
that a message existed.

**Two planes, exactly as 004/005.** The **real-time plane** reuses the existing
self-hosted in-region socket.io `/session` gateway (env-gated) — chat is delivered
to entitled participants over chat-scoped socket rooms + chat events, with a
**REST-authoritative history fallback** so a message is never "sent" merely because
a frame went out. The **authoritative plane** is the NestJS backend: it decides
**who may send what to whom** (default-deny on private channels and announcements),
is the source of truth for **message history**, enforces **retention** via a
**server-side, idempotent, due-time-bucketed scheduled job** (Article X), performs
**tombstone deletion**, produces the **compliance export**, and records every
trust-relevant action through the existing `AuditRecorder` (Article XIV).

**This feature is a NEW `ChatModule` that EXTENDS 004's room and reuses its seams.**
Unlike 005 (which extended `MediaModule` because the share capability is welded to
the media credential), chat is a **distinct concern** with its own retention
sweeper and export surface, so it is a **sibling module** (`apps/api/src/chat/`)
that reuses — does not redefine — 004's `/session` gateway + `SessionRealtimePort`
(extended with chat push events, the 005 pattern), the `AuditRecorder` port
(Article XIV), the public **token-verified-in-handler** pattern for participant/
guest surfaces, the `@OrgScoped` + `@RequirePermission` + `TenantPrismaService`
pattern for the compliance-export staff surface, the `MediaSession`/
`ParticipantMediaState` roster + resolved-identity context (004), and the
`@nestjs/schedule` + `FOR UPDATE SKIP LOCKED` + guarded-`updateMany` sweeper shape
(004's `SessionReconcileSweeper`). New persistence is **additive only**:
`ChatChannel` (1:1 with `MediaSession`), `ChatPolicy` (room-level chat-control state:
announce mode, the two private toggles, the pinned message), `ChatMessage` (the
retention/moderation/pin/export unit, with the tombstone fields), `ChatMessageRecipient`
(private-party scope), and `ChatModerationEvent` (the append-only control/record +
retention trail), plus five enums. No existing model is rewritten.

**New control surface** is a small set of REST endpoints under `/session` (post
room/announcement/private message; read history; set policy; pin/unpin; moderation
delete; read canned/compliance set) + a `@OrgScoped` compliance **export** under
`/orgs/:orgId/session/...`, plus five new push events on the existing `/session`
gateway. Cross-feature dependencies owned by higher-numbered features are consumed
via ports with safe defaults: the per-vertical announce/private default + canned/
compliance content via **`TemplateChatPolicyPort`** (011/012; safe default host-only
+ empty sets), the retention policy **value** + legal-hold flag via
**`RetentionPolicyPort`** (014; safe default "meeting-end + org window"), and file
access via **`FileLinkPort`** (010; safe default "reference renders, no access
granted"). The `chat:export` permission is added to the 001 RBAC catalog (mapped to
Owner/Admin/Auditor).

## Technical Context

**Language/Version**: TypeScript 5.9 (repo strict config — `strict`,
`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`,
`useUnknownInCatchVariables`, `verbatimModuleSyntax`; **no `any`**). Node.js 24 LTS.

**Primary Dependencies**: NestJS 11 (ESM, NodeNext) · `@nestjs/websockets` +
`@nestjs/platform-socket.io` + `socket.io` (present; the 004 `/session` gateway is
**extended** with chat events, no new gateway) · `@nestjs/schedule` (present; a
**new** chat retention sweeper `@Cron`, the 004 sweeper shape) · Prisma 7.8 +
`@prisma/adapter-pg` · `@nestjs/swagger` → OpenAPI 3.1 · `class-validator` /
`class-transformer` DTOs (global ValidationPipe whitelist + forbidNonWhitelisted) +
Zod reserved for external payloads (none inbound at MVP) · Pino structured logs. No
new runtime dependency is introduced. Frontend: React 19 + Vite, react-router v7,
TanStack Query v5 (chat **history + control/send** endpoints) over `@repo/api-client`,
the existing `socket.io-client` session hook (extended for chat deltas → cache
invalidation), react-i18next (en + hi), MSW from the OpenAPI contract.

**Storage**: PostgreSQL 17 via Prisma. **Additive models only**: `ChatChannel`
(1:1 with `MediaSession`), `ChatPolicy` (1:1 with `ChatChannel`), `ChatMessage`,
`ChatMessageRecipient`, `ChatModerationEvent`, and enums `ChatAnnounceMode`,
`ChatMessageScope`, `ChatMessageState`, `ChatDeletionReason`,
`ChatModerationEventType`. `AuditActorType` (001) is reused. No existing model is
rewritten. See [data-model.md](./data-model.md).

**Testing**: Vitest 4. API: black-box over a booted Nest app
(`apps/api/test/helpers.ts`), the SFU mocked at `MediaServerPort` (the room 004),
the realtime gateway overridden with the recording `SessionRealtimePort` adapter
(the suite opens no socket), the retention sweeper invoked directly (deterministic,
no waiting on a tick), and the 010/014/011-012 ports bound to stubs. Web/admin:
Vitest + @testing-library/react, HTTP mocked with MSW from the OpenAPI contract; no
live socket. See [quickstart.md](./quickstart.md).

**Target Platform**: Linux server (API) + modern evergreen browsers (web/admin SPA).
Chat residency: AWS Mumbai (all chat messages, history, records, exports stay
in-region — DPDP baseline, Article IV).

**Project Type**: Web application — NestJS control-plane API + two React SPAs in the
existing pnpm monorepo. Matches the established `apps/api`, `apps/web`, `apps/admin`,
`packages/*` layout; the API change lives in a **new** `apps/api/src/chat/` module
(a 004 sibling that reuses 004's gateway/seams).

**Performance Goals**: A room message reaches connected participants within the
004 control-plane budget (a few seconds) on the socket fast path; history reads are
indexed cursor pages (`[organizationId, chatChannelId, createdAt]`). The retention
sweeper buckets by due-time and claims with `FOR UPDATE SKIP LOCKED` so it never
enumerates per-message timers. Private delivery is O(parties) socket emits to
identity rooms. Permission/matrix checks are sub-request DB reads.

**Constraints**: Default-deny on every announce, private send, pin, moderation, and
export path (Articles I/VI) — enforced at the control plane, not the UI. The
**tombstone-not-erase invariant** must hold under retention **and** moderation,
including admin "hard" delete (Articles IX/XIV). Retention is **server-authoritative,
idempotent, bucketed by due-time**; a missed tick is recoverable (Article X). Tenant
isolation at the data-access layer on every chat surface (Article VII). DPDP
residency: chat data stays in-region; chat stores **no file content** (only a
reference) and **no consent capture** (only surfaces/records the prompt) (Article IV).
Server-authoritative chat-history + chat-control state; clients never own chat truth
(Articles X/XIII).

**Scale/Scope**: **MVP slice** — room chat + message history + host announcements +
full audit coverage of the trust-relevant actions in scope (US1, US2; the tasks-note
MVP). **V1 slice** — private-message matrix (US3), pinning + canned/compliance
prompts (US4), file-link references (US5), server-authoritative retention with
tombstoning (US6), manual moderation with tombstoning (US7), and compliance export
(US8). **Out of scope (documented, unimplemented)**: persistent cross-meeting
messaging; assisted/automated moderation (profanity/PII detection, auto-redaction —
V2, the record model is *designed to accommodate* it, FR-031); reactions, threads/
replies, typing indicators, read receipts, message **editing**, rich media/embeds;
file storage/upload/preview (010); the retention-policy admin UI (014); the audit
storage backbone (009); the session-timeline/analytics views (013/018); consent
capture + template authoring (012/011); per-breakout chat scoping (until 007). All
cross-feature seams are consumed via ports / the existing recording interface with
safe defaults.

## Constitution Check

*GATE: evaluated before Phase 0 and re-checked after Phase 1 design. Result: PASS —
no exceptions required (the audit-store-via-port reuse is the already-recorded
Article XIV exception inherited from 001).*

| Article | Verdict | How this plan complies |
|---|---|---|
| **I — Security by default** | PASS | Chat is default-deny on every privileged path: announcements are **host-only** by default (safe default unless the template seam widens it, and any widening is a recorded host action — FR-005/FR-007), private messaging is gated by a **default-deny role-pair matrix** with participant↔participant off (FR-008/FR-009), and pin/moderation/export are permission-gated. An insecure relaxation (enabling client↔client DMs) is impossible by design (not a toggle); enabling a host-governed pair is a deliberate **recorded** policy change — never a silent default. |
| **II — Niche-aware UX** | PASS | The announce/private defaults, the contextual chat panels visible per role, the canned-message set, the compliance-prompt set, and all labels are carried per vertical from the meeting's template via `TemplateChatPolicyPort` (011) + the i18n layer (FR-007/FR-012/FR-015/FR-029); the underlying chat/scope/retention/tombstone model is identical across verticals (relabel = i18n only). |
| **III — Low-friction joining** | PASS | No new join friction. A participant already in the room (001/002/003/004) chats with their existing identity (member or guest); guests are attributed by their resolved guest identity with no account (FR-001/FR-024). Sending/canned/compliance actions are one action. |
| **IV — Compliance posture first (DPDP)** | PASS | Retention is server-authoritative and policy-driven with a safe default and legal-hold honoring (FR-016/FR-019), deletion is **tombstone** so the record survives content removal (FR-018), export is the compliance evidence path (FR-022/FR-023), all chat data stays **in-region**, chat stores **no file content** (reference only — FR-013) and **no consent capture** (surfaces/records the prompt only; 012 owns acceptance — FR-015/C8). Data minimization: ordinary messages are history (retained per policy), audit captures only trust-relevant events. |
| **V — Workflow over bloat** | PASS | Every capability maps to delivering a session (post a link/instruction, coordinate privately, pin the agenda, one-click a reminder) or proving compliance (accountable, exportable, retained-by-policy chat). Explicitly **not built**: persistent cross-meeting inbox, assisted moderation, reactions/threads/typing/receipts/edit/embeds — kept out to keep the slice focused (Out of Scope). |
| **VI — Least privilege / default-deny** | PASS | The private matrix is least-privilege (default-deny, participant↔participant off; host-governed pairs off by default). Announce, pin, moderate, and export are each permission-checked server-side; a non-permitted announce/private/delete/export is **denied with a clear reason and recorded** (FR-006/FR-009/FR-020/FR-022). Export is gated to a compliance role (Owner/Admin/**read-only Auditor**) — the Auditor is strictly read-only, and an export is a read. Ambiguity resolves to deny + audit. |
| **VII — Multi-tenant isolation** | PASS | `ChatChannel`, `ChatPolicy`, `ChatMessage`, `ChatMessageRecipient`, `ChatModerationEvent` are tenant-scoped (`organizationId`) and added to `TENANT_OWNED_MODELS` so the tenant client auto-scopes them; participant surfaces use the org-claim-scoped raw client (the 004 split), the export uses `TenantPrismaService`. No chat/record/export of one org/meeting is visible or actionable by another — cross-org access is `NOT_FOUND` (FR-025/SC-014). |
| **VIII — Privacy & consent first-class** | PASS (seam) | This feature authors/stores no consent. A "Please confirm consent" message is a **prompt** whose content comes from the template/consent seam; **acceptance/versioning/gating is owned by 012** (FR-015/C8). Private-message bodies are exposed only to the parties and to a permitted compliance export (Article IV); the export *access* is itself audited. Recorded as a deferred dependency. |
| **IX — Data minimization & retention** | PASS | Chat (a named data class) has an **organization-configurable retention policy** (value via 014 port) and a **defined deletion path** (the tombstone sweep), defaulting to the shortest defensible window (meeting-end + org default) and never indefinite (FR-016/FR-017). **Legal hold overrides deletion and is audited** (FR-019). Tombstone retains only metadata after content removal (data minimization on deleted content). |
| **X — Server-authoritative scheduling** | PASS | Retention deletion is decided + executed **server-side**, **idempotently** (guarded `updateMany WHERE deletedAt IS NULL` → exactly-once), **bucketed by due-time** (`retentionDueAt` / meeting-end + window), and **health-monitored** (per-run heartbeat log, the 004 sweeper shape). A missed/overlapping tick is recoverable on the next run; clients never own retention truth (FR-017/SC-008). The chat-control + history state is likewise server-authoritative (FR-028). |
| **XI — Contract-first API** | PASS | All chat-control + history + export endpoints are NestJS controllers with `@nestjs/swagger` → OpenAPI 3.1; `@repo/api-client` is regenerated and committed; frontends consume the generated client only. The five new socket events are documented in [contracts/chat-realtime.md](./contracts/chat-realtime.md) (socket.io is outside the OpenAPI HTTP contract — the 003/004/005 convention). |
| **XII — Idempotency & safe retries** | PASS | Every state-changing chat action is a guarded compare-and-set; a **re-delete of a tombstoned message is an idempotent no-op** (returns the tombstone, makes no change), the retention sweep is idempotent (exactly-once tombstone), pin/policy are LWW on room-level state, and an invalid transition (pin a tombstone, act on a terminal room) returns a typed **409** — never silently coerced (FR-018/FR-028; errors.md). |
| **XIII — Observability** | PASS | Every chat-control request carries the `x-correlation-id` (existing middleware) and that id is stamped on the `ChatMessage`/`ChatModerationEvent` row, the emitted audit event, and the broadcast delta; logs are structured Pino with PII/secret redaction. `console.log` is not used. |
| **XIV — Tamper-evident audit log** | PASS (recorded exception inherited) | Every trust-relevant chat action (announcement + denied, private send + denied [scope/parties, **never** body], policy change, pin/unpin, moderation deletion + denied, scheduled retention deletion, export) is emitted through the existing `AuditRecorder` port — the recorded Article XIV exception from 001 (Postgres-backed until 009's hash-chained backbone lands; no event lost). The export **success** emits `chat.exported` in-handler; a **denied export** is the only chat refusal gated at the `@RequirePermission('chat:export')` guard, so it is recorded by that guard's standard `access.denied` event (the feature-001/002 convention) rather than a chat-specific `*_denied` action — `CHAT_ACTIONS` therefore contains **no** `chat.export_denied`. An **ordinary room message being posted is NOT audited** — it is *history* (FR-027, the 004 audit-vs-operational split). The `ChatMessage`/`ChatModerationEvent` rows carry the data 013 needs to place each action on the session timeline. The new `CHAT_ACTIONS` catalog is added to `packages/shared` + the recorder allowlist (the 005 pattern). |
| **XV — Tests are mandatory** | PASS | Critical paths get negative tests: private-matrix default-deny incl. **client bypass** + non-party visibility; **tombstone-not-erase** across retention **and** moderation incl. admin hard delete; retention **idempotency** (re-run/missed/overlapping tick) + legal-hold suppression + missing-policy default; moderation default-deny; export default-deny + private-to-compliance-only; audit coverage + append-only; tenant isolation; history fallback/reconcile. Listed in [quickstart.md](./quickstart.md) and Phase 1. |
| **XVI — Reproducible migrations & builds** | PASS | One additive Prisma migration (`pnpm --filter @repo/database migrate:dev -- --name chat`). **Ordering constraint:** because `ChatChannel` has a 1:1 FK to `MediaSession` (004) and `ChatMessage`/`ChatModerationEvent` reuse the `AuditActorType` enum (001), the migration's timestamp prefix MUST sort **after** 005's `20260611150603_screen_share` so a fresh `prisma migrate deploy` applies them in dependency order (the exact pitfall 005's plan recorded). Filed dated 2026-06-12. No `prisma/migrations-extra/` SQL is required for 006 (append-only enforcement on the audit store is 009's; chat rows are append-friendly by service convention — body cleared on tombstone, rows never deleted — hardened by 009). |
| **XVII — Type safety & boundary validation** | PASS | Strict TS, no `any`. Every external boundary validated: class-validator DTOs (global ValidationPipe whitelist + forbidNonWhitelisted) for HTTP, including the message length/non-empty rule (FR-004); the socket carries **no mutations** so there is no socket write path to validate; `@ApiProperty({ type })` is explicit (tsx/esbuild emit no decorator metadata — repo gotcha). |
| **XVIII — Quality gates** | PASS | `pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build` must be green; contract regen (`@repo/api-client generate`) is part of the change. |
| **XIX — Generated clients only** | PASS | web/admin call `@repo/api-client` exclusively for chat history/control/send/export; no bespoke fetch layer. The session socket hook is a live-delta/cache-invalidation signal (not an API client), reused from 004 — the established pattern. |
| **XX — Frontend testing & contract-driven mocks** | PASS | Chat UI (panel, room/announcement/private tabs, compose, pin, canned/compliance, moderation, export affordance) has Vitest + RTL tests; HTTP is mocked via MSW generated from OpenAPI (single layer); the session socket is mocked at the hook boundary so no real socket runs; frontend work can start against MSW before endpoints are wired. |

**Cross-cutting**: Accessibility (WCAG 2.2 AA) — every chat surface (compose, tabs,
pin, canned/compliance, moderation, export) is keyboard-operable; new messages/
announcements are announced to assistive technology via a live region; message scope
(room/announcement/private) carries a **non-color cue** (icon + text, not color
alone); focus is managed for read + compose (FR-030/SC-015). i18n — all
participant-facing chat strings are en+hi keys, niche-aware via the template/i18n
seam (FR-029). Default-deny — every ambiguous announce/private/moderation/export
permission resolves to denial plus an audit event.

**No Complexity Tracking entries** — the design introduces no constitution
deviation. The new `ChatModule` is a sibling of `MediaModule` (not a new auth scheme
or transport); the audit-store-via-port reuse is the already-recorded Article XIV
exception from 001.

## Deferred dependencies (build-order seams)

This feature is number 006; capabilities owned by higher-numbered features are
consumed via ports with safe defaults and recorded here. The strict numeric build
order (001→019) is respected: nothing a later feature owns is built here. Conversely,
006 **owns no capability an earlier feature stubbed** — chat is the first feature to
introduce in-meeting messaging, so there is no earlier stub to *replace* (unlike
009-owned audit storage, which 006 continues to consume via the 001 port). All seams
below are forward (later-feature-owned) dependencies.

**Consumed seams (depend on a port / the existing interface; safe default; no live build tonight):**

- **004 media control plane (inbound, REAL — already built):** chat **extends**
  004's room. It reuses the `/session` socket.io gateway + `SessionRealtimePort`
  (adds five chat push events + a per-identity socket room for private delivery), the
  `MediaSession`/`ParticipantMediaState` roster + resolved-identity context (to
  resolve the actor and the role-pair matrix), the public token-verified-in-handler
  pattern, and the `@nestjs/schedule` + `FOR UPDATE SKIP LOCKED` sweeper shape (a
  **new** chat retention sweeper, modeled on `SessionReconcileSweeper`). 004 is
  authoritative for "who is in the room"; chat adds "who said what to whom".
- **011/012 per-vertical chat config via `TemplateChatPolicyPort`:** the per-vertical
  default of *who may announce*, the contextual-panel/label config, the
  **canned-message** set, and the **compliance-prompt** set are supplied by the
  meeting's template (011) / consent notice text (012). Default
  `DefaultChatPolicyAdapter` returns the safe **host-only announce** default with
  **empty** canned/compliance sets (mirroring 005's `HostOnlySharePolicyAdapter` /
  002's `UnlimitedPlanLimitsAdapter`). When 011/012 land they replace the binding
  without changing the interface; a host's explicit policy change always overrides
  the default and is recorded. **Consent acceptance is NOT captured here** — chat
  surfaces and records the prompt; 012 owns acceptance/versioning/gating (FR-015/C8).
- **014 retention policy value + legal hold via `RetentionPolicyPort`:** the
  organization's configurable **chat** retention window (per data class) and the
  per-session **legal-hold** flag are owned by 014 (admin console). Default
  `DefaultRetentionPolicyAdapter` returns the safe **"retain until meeting-end + the
  org default window"** (env `CHAT_RETENTION_DEFAULT_DAYS`) and **no legal hold**.
  This feature owns the **enforcement** (the server-side, idempotent, due-time
  scheduled tombstone sweep, Article X); it does not build the admin UI that sets the
  value. When 014 lands it replaces the binding without changing the interface.
- **010 file access via `FileLinkPort`:** a `ChatMessage.fileRef` references a file
  **owned and access-controlled by 010**. Default `UnavailableFileLinkAdapter`
  reports the reference as **renderable but not access-resolved** (the link shows as
  a reference; access is not granted by chat — default-deny at the file owner). Chat
  never uploads/hosts/previews content; a tombstone clears `fileRef` (the reference
  is content). When 010 lands it replaces the binding; full access resolution
  attaches without reshaping `ChatMessage` (FR-013/SC-007).
- **009 audit backbone:** emit via the existing `AuditRecorder` (Postgres-backed
  recording interface, the recorded Article XIV exception from 001). When 009 lands,
  the same `chat.*` events flow through the hash-chained store unchanged. The new
  actions are added to the shared `CHAT_ACTIONS` catalog and the recorder's runtime
  allowlist. The compliance **export** artifact is composed for **009's evidence
  pack** via the audit seam (FR-023) — this feature produces the artifact shape; 009
  owns the durable evidence-pack composition.
- **013 session timeline (outbound seam):** `ChatMessage` + `ChatModerationEvent`
  rows carry actor, target, action, scope, before/after, timestamp, and correlation
  id — the exact data 013 needs to place chat actions (announcement, private send,
  policy change, pin/unpin, moderation/retention deletion, export) on the
  chronological session timeline. This feature does not build the timeline view; it
  provides the data.
- **007 breakout scoping (future):** at MVP chat operates in the **main room** (004).
  Chat actions are recorded against the room/`MediaSession` in which they occur; when
  breakouts (007) land, per-breakout chat scoping is governed by 007 — this feature
  assumes no cross-breakout chat and reshapes nothing for it.

## Project Structure

### Documentation (this feature)

```text
specs/006-chat/
├── plan.md              # This file
├── research.md          # Phase 0 — decisions + rationale + alternatives (clarify-focus items + integration patterns)
├── data-model.md        # Phase 1 — Prisma additions: models, enums, relations, indexes, scoping, state machines
├── quickstart.md        # Phase 1 — how to exercise the feature + verify locally (test matrix)
├── contracts/           # Phase 1 — endpoint + realtime-event contracts
│   ├── README.md
│   ├── chat-messages.md  # post room/announcement/private message; read authoritative history
│   ├── chat-control.md   # set policy; pin/unpin; moderation delete; canned/compliance read
│   ├── chat-export.md    # compliance export (RBAC-gated, recorded, evidence-pack)
│   ├── chat-realtime.md  # /session socket.io events added for chat (push-only)
│   └── errors.md         # typed error codes incl. 403/409 semantics
├── spec.md              # Input
└── tasks.md             # Phase 2 — created by /speckit-tasks (NOT here)
```

### Source Code (repository root) — matches the existing scaffold

```text
apps/api/src/
├── chat/                                # NEW ChatModule (a 004 sibling; reuses 004's gateway/seams)
│   ├── chat.module.ts                   # NEW — controllers + services + ports + the retention sweeper
│   ├── chat.controller.ts               # NEW — PUBLIC token-verified: post room/announcement/private, read history
│   ├── chat-control.controller.ts       # NEW — PUBLIC host: set policy, pin/unpin, moderation delete, canned/compliance read
│   ├── chat-export.controller.ts        # NEW — @OrgScoped + @RequirePermission('chat:export') compliance export
│   ├── chat.service.ts                  # NEW — post/history, scope visibility, audit, realtime publish; ensureChannel/Policy
│   ├── chat-private.service.ts          # NEW — the role-pair matrix authorization + per-party delivery (V1)
│   ├── chat-control.service.ts          # NEW — announce/private policy (LWW), pin/unpin (LWW) (V1)
│   ├── chat-moderation.service.ts       # NEW — the tombstone primitive (guarded updateMany, body+fileRef cleared, row kept) + moderation delete (default-deny); reused by the retention sweeper (V1)
│   ├── chat-export.service.ts           # NEW — compose the compliance artifact (incl. tombstoned + private for compliance role) (V1)
│   ├── chat-retention.service.ts        # NEW — retention-due maintenance: compute retentionDueAt + legalHold from the RetentionPolicyPort (V1)
│   ├── chat-retention.sweeper.ts        # NEW — @nestjs/schedule @Cron: due-time tombstone sweep (SKIP LOCKED, idempotent) reusing chat-moderation's tombstone primitive (V1, Article X)
│   ├── chat.mappers.ts                  # NEW — the single DTO projection point (message/history/policy/export + role mapping)
│   ├── template-chat-policy.port.ts     # NEW — TemplateChatPolicyPort + DefaultChatPolicyAdapter (011/012 seam)
│   ├── retention-policy.port.ts         # NEW — RetentionPolicyPort + DefaultRetentionPolicyAdapter (014 seam)
│   ├── file-link.port.ts                # NEW — FileLinkPort + UnavailableFileLinkAdapter (010 seam)
│   └── dto/
│       └── chat.dto.ts                  # NEW — message/history/policy/export/canned DTOs (+ wire enums)
├── media/
│   ├── media.gateway.ts                 # EXTEND — 5 chat push emitters + join the per-identity socket room on handshake
│   ├── session-realtime.port.ts         # EXTEND — add chatMessage/chatAnnouncement/chatPrivate/chatState/chatDeleted
│   └── session-realtime.noop.ts         # EXTEND — no-op the 5 new chat methods
├── audit/
│   └── chat-events.ts                   # NEW — typed chat audit-event constructors (mirror screen-share-events.ts)
├── audit/audit-recorder.service.ts      # EXTEND — widen KNOWN_ACTIONS with CHAT_ACTIONS
├── rbac/…                               # EXTEND — add the 'chat:export' permission → Owner/Admin/Auditor (the 001 RBAC catalog)
├── common/error-codes.ts               # EXTEND — add chat error codes (ANNOUNCE_NOT_PERMITTED, PRIVATE_NOT_PERMITTED, …)
└── config/env.ts                        # EXTEND — CHAT_MESSAGE_MAX_CHARS, CHAT_RETENTION_DEFAULT_DAYS, CHAT_RETENTION_SWEEP_ENABLED

apps/api/test/                           # NEW black-box specs (see quickstart.md for the matrix)
├── us1-chat-room-history.spec.ts            ├── us6-chat-retention-tombstone.spec.ts
├── us2-chat-announcements.spec.ts           ├── us7-chat-moderation.spec.ts
├── us3-chat-private-matrix.spec.ts          ├── us8-chat-export.spec.ts
├── us4-chat-pin-canned.spec.ts              ├── chat-tenant-isolation.spec.ts
├── us5-chat-file-link.spec.ts               ├── chat-audit-coverage.spec.ts
└── chat-history-fallback.spec.ts            └── (retention idempotency covered in us6)

packages/database/prisma/
└── schema.prisma                        # EXTEND — additive: ChatChannel, ChatPolicy, ChatMessage, ChatMessageRecipient, ChatModerationEvent + 5 enums

packages/database/src/
├── tenant.ts                            # EXTEND — add the 5 chat models to TENANT_OWNED_MODELS
└── index.ts                             # EXTEND — re-export the new models + enums

packages/shared/src/
├── audit.ts                             # EXTEND — add CHAT_ACTIONS catalog + union member; AuditEventInput action union
└── index.ts                             # EXTEND — re-export CHAT_ACTIONS / ChatAction

packages/api-client/src/schema.ts        # REGENERATE + commit (openapi-typescript)

apps/web/src/
├── pages/session/
│   ├── room.tsx                         # EXTEND — mount the chat panel (room/announcement/private tabs, pinned area)
│   ├── chat-panel.test.tsx              # NEW — RTL + MSW (tabs by role, compose validation, tombstone view, pinned)
│   └── chat-a11y.test.tsx               # NEW — keyboard + live region + non-color scope cue + en/hi
├── hooks/
│   ├── use-chat.ts                      # NEW — TanStack Query: history + post/announce/private/policy/pin/delete (control endpoints)
│   ├── use-chat.test.ts                 # NEW — query/mutation + socket-delta cache invalidation
│   └── use-session-socket.ts            # EXTEND — handle the 5 new chat push events → chat cache invalidation
└── locales/{en,hi}.ts                   # EXTEND — session.chat.* i18n keys (niche-aware via the template seam later)

apps/admin/src/
├── pages/sessions/index.tsx             # EXTEND (read-only) — surface a compliance EXPORT affordance (gated to chat:export)
└── hooks/use-chat-export.ts             # NEW — TanStack Query: GET the export (org-scoped)
```

**Structure Decision**: Web application in the existing pnpm monorepo. Because chat
is a **distinct concern** (its own retention sweeper + export surface) that is **not
coupled to the media credential**, the API change lives in a **new
`apps/api/src/chat/` module** that is a **sibling of `MediaModule`** and **reuses**
004's `/session` gateway (extended with chat events + a per-identity room),
`SessionRealtimePort`, `AuditRecorder`, the public token-in-handler pattern, the
`@OrgScoped`/`TenantPrismaService` pattern, and the sweeper shape. This differs from
the 003→004→005 chain (where 005 *extended* `MediaModule` because the share track
rides the media token) and instead mirrors how `LobbyModule` and `MediaModule` are
sibling modules sharing `AuthModule`/`RbacModule`/the audit port. The frontend
mirrors the 004/005 session room: chat history + control over TanStack Query +
`@repo/api-client`, live deltas via the existing session socket hook that invalidates
the chat cache; the compliance export is a read-only org-scoped admin affordance.

## Phase 0 — Outline & Research

See [research.md](./research.md). Resolves every clarify-focus item (C1 the
private-message matrix; C2 retention default + tombstone-not-erase + server-
authoritative schedule; C3 export includes private + who may; C4 manual vs assisted
moderation) plus the feature-specific standing-decision questions (C5 file links vs
010; C6 realtime + the 004 boundary; C7 audit vs history + 009/013; C8 consent
prompts vs 012; C9 excluded features) and the integration patterns (R1 new
ChatModule reusing 004's gateway/seams; R7 chat-scoped rooms + per-identity private
delivery + REST fallback; R3/R14 the new retention sweeper + migration ordering; R9
announce/pin/canned/compliance; R10 identity + tenant scoping; R11 validation; R12
a11y/i18n; R13 frontend data flow).

**Output**: research.md with all decisions, rationale, and alternatives recorded.

## Phase 1 — Design & Contracts

- **data-model.md** — `ChatChannel` (1:1 with `MediaSession`), `ChatPolicy` (1:1 with
  `ChatChannel`: announce mode, the two private toggles, the pinned message),
  `ChatMessage` (scope/author/body/fileRef/tombstone fields/retentionDueAt/legalHold),
  `ChatMessageRecipient` (private parties), `ChatModerationEvent` (append-only
  control/record + retention trail); enums `ChatAnnounceMode`, `ChatMessageScope`,
  `ChatMessageState`, `ChatDeletionReason`, `ChatModerationEventType`; fields,
  relations, indexes, tenant scoping; the message lifecycle (active → tombstoned),
  the room chat-control LWW state, and the private-pair authorization machine; the
  additive `TENANT_OWNED_MODELS` entries; the FR-031 extensibility note.
- **contracts/** — the chat-control + history + export endpoints (post room/
  announcement/private message, read history, set policy, pin/unpin, moderation
  delete, canned/compliance read, compliance export) with method/path/DTO shapes and
  typed error codes including 403 (default-deny: not permitted to announce/private/
  pin/delete/export) and 409 (invalid transition: pin a tombstone / terminal room)
  semantics; the five new `/session` push events (push-only) + the per-identity room
  for private delivery.
- **quickstart.md** — env setup, migration (with the after-005 ordering), contract
  regen, gate commands, and the test matrix (including the negative/critical paths —
  private-matrix bypass, tombstone-not-erase across retention + moderation, retention
  idempotency + legal-hold + missing-policy default, export default-deny + privacy,
  audit coverage + append-only, tenant isolation, history fallback) to exercise the
  feature locally without a live SFU or socket.
- **Agent context** — refresh the managed Spec Kit block in `CLAUDE.md` to point at
  this plan.

**Output**: data-model.md, contracts/*, quickstart.md, updated agent context.

## Phase 2 — Task planning approach

`/speckit-tasks` will derive a dependency-ordered `tasks.md`. Per the feature's
tasks note — **MVP = room chat + host announcements; private messages, pinning,
retention config, and export = V1; keep the deletion-vs-audit invariant explicit in
tests** — the ordering is: shared/audit/error-code/RBAC catalog extensions
(`CHAT_ACTIONS`, error codes, `chat:export` permission) → Prisma migration
(`ChatChannel`/`ChatPolicy`/`ChatMessage`/`ChatMessageRecipient`/`ChatModerationEvent`
+ 5 enums, **timestamped after 005**) + `TENANT_OWNED_MODELS` + client regen → the
three ports with safe-default adapters (`TemplateChatPolicyPort`,
`RetentionPolicyPort`, `FileLinkPort`) → **room chat post + authoritative history +
audit-vs-history split** (`chat.service`) (**MVP, critical-path, with the
history-fallback test**) → **host announcements** with default-deny + the template
announce default (**MVP, critical-path, with the denied test**) → extend the
`/session` gateway + `SessionRealtimePort` + noop with the 5 chat push events + the
per-identity room → **private-message matrix** (`chat-private.service`) with
server-side default-deny + per-party delivery (**V1, critical-path, with the
client-bypass + non-party-visibility tests**) → **pinning + policy** (LWW) + canned/
compliance read (**V1**) → **moderation delete** (tombstone) with default-deny
(**V1, critical-path, tombstone-not-erase test incl. admin hard delete**) → **the
retention sweeper** (due-time tombstone sweep, idempotent, legal-hold-aware) (**V1,
critical-path, idempotency + missing-policy + legal-hold tests, Article X**) →
**compliance export** (RBAC-gated, incl. tombstoned + private-for-compliance-only,
recorded, evidence-pack) (**V1, critical-path, default-deny + privacy tests**) →
tenant-isolation + audit-coverage suites → frontend: `use-chat` hooks, the chat
panel (tabs by role, compose, pinned, canned/compliance, moderation, export
affordance), session-socket chat deltas → admin export affordance → contract regen +
gates. **Mark the private-matrix default-deny, the tombstone-not-erase invariant
(retention + moderation), retention idempotency, export authorization, and audit
coverage as critical-path with negative tests.**

## Progress Tracking

- [x] Phase 0 — research.md generated (all clarify-focus items resolved)
- [x] Phase 1 — data-model.md, contracts/, quickstart.md generated
- [x] Phase 1 — agent context (CLAUDE.md SpecKit block) updated
- [x] Constitution Check — PASS pre-design and re-checked post-design (no exceptions)
- [ ] Phase 2 — tasks.md (created by /speckit-tasks, not this command)
