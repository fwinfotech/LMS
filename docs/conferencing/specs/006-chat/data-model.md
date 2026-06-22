# Phase 1 — Data Model: Chat & Message History (feature 006)

**Branch**: `006-chat` | **Date**: 2026-06-12 | **Spec**: [spec.md](./spec.md) ·
[research.md](./research.md)

**Additive only.** No existing model is rewritten. The chat context attaches to a
004 `MediaSession` 1:1. `ChatMessage` and `ChatModerationEvent` are
**append-friendly** by service convention now (a tombstone *clears the body* via an
`UPDATE` but **never deletes the row**; the moderation/audit trail is never updated
after insert) — hardened by feature 009's append-only trigger work later, exactly as
005's `ScreenShareEvent`. All chat models are tenant-scoped (`organizationId`,
Article VII) and added to `TENANT_OWNED_MODELS`.

The schema lives at `packages/database/prisma/schema.prisma`; this document is the
authoritative description the migration is generated from. Prisma 7 + `@prisma/
adapter-pg`; no `url` in `schema.prisma` (Prisma 7).

---

## Entity overview

| Entity | Purpose | Cardinality | Spec Key Entity |
|---|---|---|---|
| `ChatChannel` | The per-room chat context: the room/announcement channels + the room's chat-control state lives on its sibling `ChatPolicy`. 1:1 with `MediaSession`. | 1 per `MediaSession` | Chat Channel (per room) |
| `ChatPolicy` | The room's authoritative chat-control state: who may announce, the private-messaging matrix toggles, the pinned message. LWW host-authoritative. | 1 per `ChatChannel` | Chat Permission State; Pinned Message |
| `ChatMessage` | One message: author, scope (room/announcement/private), body, optional file reference, timestamps, lifecycle (active → tombstoned). The unit retention/moderation/pin/export act on. | many per `ChatChannel` | Message |
| `ChatMessageRecipient` | For a **private** message: one row per intended recipient party (sender + recipients) — governs private visibility server-side. | many per private `ChatMessage` | Private Conversation / Recipient Scope |
| `ChatModerationEvent` | The append-only moderation/control + retention record (delete, retention-delete, pin/unpin, policy change, the default-deny denials) — feeds audit + the 013 timeline. | many per `ChatChannel` | Chat Audit/Record Event; Retention Outcome/Tombstone |

Export (`Chat Export Artifact`) is **not** a stored entity — it is **composed on
demand** from `ChatMessage` (+ recipients) and recorded as an action
(`chat.exported`) composed for the 009 evidence pack (R4). No export blob is
persisted by this feature.

---

## Enums (additive)

```prisma
/// Who may post an announcement to the whole room (FR-005/FR-007, C-host-only).
/// The room's initial mode is the per-vertical default from the template seam
/// (011); HOST_ONLY is the safe default-deny baseline. A host change overrides
/// it (recorded).
enum ChatAnnounceMode {
  HOST_ONLY     // default-deny baseline: only the host may announce
  HOST_AND_ASSISTANT // host + assistants may announce (template/host opt-in)
}

/// The scope of a single message (FR-001/FR-005/FR-008). Drives delivery +
/// visibility + the export scope column.
enum ChatMessageScope {
  ROOM         // ordinary room chat — all connected participants
  ANNOUNCEMENT // host-only broadcast, visually distinct, in history
  PRIVATE      // visible only to the parties (ChatMessageRecipient rows)
}

/// A message's lifecycle (FR-018). active → tombstoned; never physically deleted.
enum ChatMessageState {
  ACTIVE     // body present, visible per scope
  TOMBSTONED // body + fileRef cleared; row + metadata retained (proves it existed)
}

/// Why a message was tombstoned (FR-018/FR-020). Distinguishes the retention path
/// from the moderation path in the record; a future automated actor is just a new
/// reason (FR-031) — no reshape.
enum ChatDeletionReason {
  RETENTION_EXPIRY // scheduled server-side retention deletion (actor SYSTEM)
  MODERATION       // a permitted role deleted it (host/assistant/admin)
  SELF             // the author deleted their own message (if policy permits)
  ADMIN_HARD       // an admin "hard" moderation — STILL tombstones (never erases)
}

/// The append-only chat control/record event type (FR-026, US7). Open set:
/// an assisted-moderation event type (V2) attaches additively WITHOUT reshaping
/// the model (FR-031). Mirrors ScreenShareEventType's role.
enum ChatModerationEventType {
  MESSAGE_DELETED    // a permitted role tombstoned a message (moderation, FR-020)
  RETENTION_DELETED  // the scheduled job tombstoned a message (FR-017)
  MESSAGE_PINNED     // host pinned a message (FR-014)
  MESSAGE_UNPINNED   // host unpinned/replaced (FR-014)
  POLICY_CHANGED     // host changed announce/private policy (FR-011)
  ANNOUNCE_DENIED    // a non-permitted announce attempt (default-deny, FR-006)
  PRIVATE_DENIED     // a forbidden private send (default-deny matrix, FR-009)
  DELETE_DENIED      // a non-permitted delete attempt (default-deny, FR-020)
}
// NOTE (R4/FR-023): the compliance EXPORT does NOT produce a ChatModerationEvent
// row. A successful export records the `chat.exported` audit event in-handler
// (after the RBAC guard passes) and persists no export blob (composed on demand);
// a DENIED export is short-circuited by the `@RequirePermission('chat:export')`
// guard BEFORE the handler runs, so it is captured by that guard's standard
// `access.denied` audit event (the feature-001/002 convention) — there is no
// in-handler code path to write an export-denied moderation row. Hence neither
// EXPORTED nor EXPORT_DENIED is a moderation-event type.
```

`AuditActorType` (`ACCOUNT | GUEST | SYSTEM`, feature 001) is **reused** for the
actor columns — not redefined.

---

## Models (additive)

### `ChatChannel` — the per-room chat context (1:1 with `MediaSession`)

| Field | Type | Notes |
|---|---|---|
| `id` | `String @id @default(uuid())` | |
| `organizationId` | `String` | tenant boundary (FR-025) |
| `mediaSessionId` | `String @unique` | 1:1 with the 004 `MediaSession` (the room) |
| `meetingId` | `String` | denormalized for per-meeting history/export queries |
| `createdAt` / `updatedAt` | `DateTime` | |

Relations: `organization`, `mediaSession` (`onDelete: Cascade`), `policy`
(`ChatPolicy?`), `messages` (`ChatMessage[]`), `moderationEvents`
(`ChatModerationEvent[]`).
Indexes: `@@index([organizationId, meetingId])`.

Created **lazily** on the first chat action in a room (idempotent on the
`mediaSessionId @unique`, the 005 `ensureState` pattern).

### `ChatPolicy` — the room's authoritative chat-control state (1:1 with `ChatChannel`)

| Field | Type | Notes |
|---|---|---|
| `id` | `String @id @default(uuid())` | |
| `organizationId` | `String` | tenant boundary |
| `chatChannelId` | `String @unique` | 1:1 with `ChatChannel` |
| `announceMode` | `ChatAnnounceMode @default(HOST_ONLY)` | who may announce; seeded from the template seam (011), safe default host-only (FR-007) |
| `allowHostParticipantPrivate` | `Boolean @default(false)` | host↔participant private on/off (host policy, FR-011) |
| `allowAssistantParticipantPrivate` | `Boolean @default(false)` | assistant↔participant private on/off (host policy, FR-011) |
| `pinnedMessageId` | `String? @unique` | the room-level pinned message (LWW, FR-014); null = none; cleared when target tombstoned |
| `pinnedByAccountId` | `String?` | last host who pinned (LWW marker) |
| `pinnedAt` | `DateTime?` | last pin change (LWW marker) |
| `policyChangedByAccountId` | `String?` | last host who changed announce/private policy |
| `policyChangedAt` | `DateTime?` | LWW marker for policy |
| `createdAt` / `updatedAt` | `DateTime` | |

`host↔assistant` private is **always permitted** (not a toggle); `participant↔
participant` is **always denied** (not a toggle) — only the two host-governed pairs
are stored as booleans (R2). Relations: `organization`, `chatChannel`
(`onDelete: Cascade`), `pinnedMessage` (`ChatMessage?` via `pinnedMessageId`, a
named relation to avoid a cycle with `messages`).
Indexes: `@@index([organizationId, chatChannelId])`.

### `ChatMessage` — one message (the retention/moderation/pin/export unit)

| Field | Type | Notes |
|---|---|---|
| `id` | `String @id @default(uuid())` | |
| `organizationId` | `String` | tenant boundary (FR-025) |
| `chatChannelId` | `String` | the owning channel |
| `mediaSessionId` | `String` | denormalized for timeline/retention queries (013/sweeper) without a join |
| `meetingId` | `String` | denormalized for per-meeting export/timeline |
| `scope` | `ChatMessageScope` | ROOM \| ANNOUNCEMENT \| PRIVATE (FR-001/5/8) |
| `authorType` | `AuditActorType` | ACCOUNT \| GUEST (never SYSTEM — only deletions are SYSTEM) |
| `authorAccountId` | `String?` | member author |
| `authorGuestId` | `String?` | guest author (001 `GuestIdentity`) |
| `authorResolvedIdentityKey` | `String` | `acct:<id>` \| `guest:<id>` — mirrors the roster key (FR-024) |
| `authorDisplayName` | `String` | claimed name captured at send (attribution survives even if the participant leaves) |
| `authorRole` | `String` | resolved chat role at send: `HOST`\|`ASSISTANT`\|`PARTICIPANT` (for export + matrix audit) |
| `body` | `String?` | the message text; **cleared (null) on tombstone** (FR-018). Max length enforced at the boundary (R11), not in schema |
| `fileRef` | `String?` | opaque reference to a file owned by 010 (R6); **cleared on tombstone**. Chat stores only the reference |
| `state` | `ChatMessageState @default(ACTIVE)` | ACTIVE → TOMBSTONED (FR-018) |
| `deletedAt` | `DateTime?` | tombstone time; null = active. The sweeper claim reads this |
| `deletionReason` | `ChatDeletionReason?` | RETENTION_EXPIRY \| MODERATION \| SELF \| ADMIN_HARD (FR-018/20) |
| `deletedByType` | `AuditActorType?` | actor that deleted (SYSTEM for retention) |
| `deletedByAccountId` | `String?` | moderator account (FR-020) |
| `deletedByGuestId` | `String?` | (rare) self-delete by a guest author |
| `legalHold` | `Boolean @default(false)` | when true, retention deletion is suppressed (FR-019); set via the 014/009 seam |
| `retentionDueAt` | `DateTime?` | computed due-time = meeting `endedAt` + org window; null until meeting ends. The sweeper buckets by this (R3) |
| `createdAt` | `DateTime @default(now())` | the authoritative send timestamp (FR-001) |
| `correlationId` | `String` | flows to logs + any emitted audit event (Article XIII) |

Relations: `organization`, `chatChannel` (`onDelete: Cascade`), `recipients`
(`ChatMessageRecipient[]`), `pinnedOnPolicy` (`ChatPolicy?` back-relation for the
pin FK).
Indexes:
- `@@index([organizationId, chatChannelId, createdAt])` — room history paging (FR-002) + export order.
- `@@index([organizationId, meetingId, createdAt])` — per-meeting export/timeline (013).
- `@@index([scope, state, retentionDueAt])` — the retention sweeper due-row scan (R3, Article X).
- `@@index([chatChannelId, scope, createdAt])` — channel-scoped reads (room vs announcement tab).

**Tombstone rule (FR-018, invariant).** Deletion sets `state=TOMBSTONED`,
`body=null`, `fileRef=null`, `deletedAt`, `deletionReason`, `deletedBy*` — and
**never deletes the row**. This holds for retention *and* moderation, including
`ADMIN_HARD`. A second deletion of a tombstoned message is a guarded no-op (the
`updateMany WHERE deletedAt IS NULL` matches zero rows) — idempotent (Edge Cases).

### `ChatMessageRecipient` — private-message party scope

| Field | Type | Notes |
|---|---|---|
| `id` | `String @id @default(uuid())` | |
| `organizationId` | `String` | tenant boundary |
| `chatMessageId` | `String` | the private message |
| `recipientResolvedIdentityKey` | `String` | `acct:<id>` \| `guest:<id>` — a party to the private exchange (FR-008) |
| `recipientRole` | `String` | resolved chat role of the recipient (for export + matrix audit) |
| `createdAt` | `DateTime @default(now())` | |

Rows are written for the **sender and each intended recipient** so server-side
visibility is a membership check (`recipientResolvedIdentityKey = caller`), never
client filtering (FR-008/SC-005). Only present for `scope = PRIVATE` messages.
Relations: `organization`, `chatMessage` (`onDelete: Cascade`).
Indexes:
- `@@unique([chatMessageId, recipientResolvedIdentityKey])` — one row per party per message.
- `@@index([organizationId, recipientResolvedIdentityKey])` — "my private conversations" retrieval (FR-012).

### `ChatModerationEvent` — append-only control/record + retention trail

| Field | Type | Notes |
|---|---|---|
| `id` | `String @id @default(uuid())` | |
| `organizationId` | `String` | tenant boundary (FR-025) |
| `chatChannelId` | `String` | the owning channel |
| `mediaSessionId` | `String` | denormalized for the timeline (013) |
| `meetingId` | `String` | denormalized for the per-meeting timeline (013) |
| `eventType` | `ChatModerationEventType` | the trust-relevant action (FR-026) |
| `actorType` | `AuditActorType` | ACCOUNT \| GUEST \| SYSTEM (SYSTEM for retention) |
| `actorAccountId` | `String?` | |
| `actorGuestId` | `String?` | |
| `targetMessageId` | `String?` | the message acted on (delete/retention/pin/unpin); null for policy/export |
| `targetParticipantKey` | `String?` | a party, where relevant (e.g. private-denied recipient) |
| `reason` | `String?` | deletion reason / denial reason (`not_permitted`, `participant_pair_denied`, …) |
| `previousValue` | `Json?` | before, for POLICY_CHANGED / pin change — PII-free |
| `newValue` | `Json?` | after / denial detail — PII-free, **never a message body** |
| `correlationId` | `String` | flows to logs + the AuditRecorder event (same id) |
| `createdAt` | `DateTime @default(now())` | |

Relations: `organization`, `chatChannel` (`onDelete: Cascade`).
Indexes:
- `@@index([organizationId, mediaSessionId, createdAt])` — the session chat timeline (013).
- `@@index([organizationId, meetingId, createdAt])` — per-meeting timeline.
- `@@index([chatChannelId, eventType, createdAt])` — moderation history view.

Written **in the same handler** as the `AuditRecorder` event (same
`correlationId`); the moderation row is the **013 timeline-feeding** record, the
audit event is the **tamper-evident** record (R8). Append-only by convention.

---

## Tenant scoping (`packages/database/src/tenant.ts`)

Add to `TENANT_OWNED_MODELS`:

```ts
// Feature 006 — chat & message history (Article VII).
'ChatChannel',
'ChatPolicy',
'ChatMessage',
'ChatMessageRecipient',
'ChatModerationEvent',
```

So the tenant client auto-injects `organizationId` into `where`/`data` for every
chat operation; a cross-org address throws `TenantIsolationError`. Participant
surfaces use the **raw client** scoped by the token's `org` claim in-handler (the
004/005 split — guests have no `@OrgScoped` request); the **export** staff surface
uses the request-scoped `TenantPrismaService` (R4/R10).

`packages/database/src/index.ts` re-exports the new models + enums (the 005
pattern).

---

## State machines

### Message lifecycle (FR-018)

```
        send (authorized + persisted)
ACTIVE ───────────────────────────────────▶ (visible per scope, in history)
   │
   │  moderation delete (host/assistant/admin/self)   ┐
   │  retention expiry (SYSTEM, due-time reached)      ├──▶ TOMBSTONED
   │  admin "hard" delete                              ┘     (body+fileRef cleared;
   │                                                          row+metadata retained)
   └─ guarded UPDATE WHERE deletedAt IS NULL  ⇒ exactly-once; a re-run is a no-op
```

`TOMBSTONED` is terminal. Legal hold (`legalHold = true`) blocks the
retention-expiry transition (FR-019) but **not** a moderation delete (a moderator
may still tombstone a held message; the hold suppresses *automatic* retention, per
Article IX).

### Room chat-control state (FR-028, LWW host-authoritative)

`ChatPolicy.announceMode`, the two private toggles, and `pinnedMessageId` are
**room-level**, resolved **last-write-wins** under concurrent co-host changes
(guarded `updateMany`; the deterministic-resolution rule of FR-028, mirroring 004's
room mode and 005's spotlight). Pinning a tombstoned message is impossible (the
target must be `ACTIVE`); tombstoning the pinned message **clears the pin** in the
same transaction (FR-014).

### Private-pair authorization (FR-008/FR-009, default-deny)

```
sender role × recipient role:
  HOST     ↔ ASSISTANT     → ALLOW (always)
  HOST     ↔ PARTICIPANT   → ALLOW iff policy.allowHostParticipantPrivate
  ASSISTANT↔ PARTICIPANT   → ALLOW iff policy.allowAssistantParticipantPrivate
  PARTICIPANT↔PARTICIPANT  → DENY (always; not a toggle)
  any other / ambiguous    → DENY + record  (Article VI default-deny)
```

---

## Cross-feature seam fields (recorded; no later-feature schema built here)

- `ChatMessage.fileRef` is the **FileLinkPort** (010) reference column — chat stores
  only the reference; access is resolved by 010 at render (R6). No file content/
  metadata table is built here.
- `ChatMessage.retentionDueAt` + `legalHold` are driven by the **RetentionPolicyPort**
  (014) value + the legal-hold flag (R3); the *value* and the admin UI are 014's.
- The `ChatModerationEvent` rows + `chat.*` audit events carry the data **013**
  needs for the session timeline; the timeline view is 013's.
- Canned-message / compliance-prompt **content** is read from the
  **TemplateChatPolicyPort** (011/012) at send time and stored as an ordinary
  `ChatMessage.body` — no template/consent table is built here (R9).

---

## Migration

One additive migration, generated via
`pnpm --filter @repo/database migrate:dev -- --name chat`, filed with a
**2026-06-12** timestamp prefix that sorts **after** `20260611150603_screen_share`
(the `ChatChannel→MediaSession` FK and the reused `AuditActorType` enum require it
for a clean `prisma migrate deploy` — R14). No `prisma/migrations-extra/` SQL is
required for 006 (append-only enforcement on the audit store is 009's; chat rows are
append-friendly by service convention and hardened by 009 later). `postinstall`
regenerates the client; `packages/api-client generate` runs after the API DTOs land.
