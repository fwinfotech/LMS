# Quickstart — Chat & Message History (feature 006)

**Branch**: `006-chat` | **Date**: 2026-06-12 | **Spec**: [spec.md](./spec.md) ·
[plan.md](./plan.md)

How to exercise the feature locally and verify it without a live SFU or a live
socket server. The chat real-time plane is the **existing `/session` socket.io
gateway** (env-gated); tests bind a **recording in-memory `SessionRealtimePort`**
and never open a socket (the 004/005 approach). The media SFU is mocked at the
`MediaServerPort` boundary (chat does not touch the media credential, but the room
it extends does). All cross-feature seams (010 file links, 014 retention value, 011/
012 template/consent, 009 audit backbone, 013 timeline) are bound to **safe-default
adapters**.

## Prerequisites

- Node.js 24 LTS, pnpm 11. Repo deps installed (`pnpm install` — `postinstall`
  regenerates the Prisma client).
- Postgres 17 dev DB up (Docker `videomeet-pg`):
  `postgresql://videomeet:videomeet@localhost:5434/videomeet`.

## 1. Apply the additive migration

```bash
pnpm --filter @repo/database migrate:dev -- --name chat
```

Creates `ChatChannel`, `ChatPolicy`, `ChatMessage`, `ChatMessageRecipient`,
`ChatModerationEvent` + the chat enums (data-model.md). The migration timestamp
prefix sorts **after** `20260611150603_screen_share` (the `ChatChannel→MediaSession`
FK + reused `AuditActorType` enum require it for a clean
`prisma migrate deploy` — research R14). Verify a fresh deploy ordering:

```bash
pnpm --filter @repo/database exec prisma migrate deploy   # against a clean DB
```

## 2. Regenerate the API contract + client

After the chat DTOs/controllers land:

```bash
pnpm --filter @repo/api openapi:emit          # → apps/api/openapi.json
pnpm --filter @repo/api-client generate       # → packages/api-client/src/schema.ts (committed)
```

## 3. Relevant env (apps/api/src/config/env.ts — added by this feature)

| Var | Default | Purpose |
|---|---|---|
| `SESSION_REALTIME_ENABLED` | `true` (tests `false`) | reuse the 004 switch; gates the chat events on the `/session` gateway |
| `CHAT_MESSAGE_MAX_CHARS` | `4000` | max message length (FR-004) |
| `CHAT_RETENTION_DEFAULT_DAYS` | `30` | safe-default retention window (meeting-end + N days) when 014 supplies none (FR-016) |
| `CHAT_RETENTION_SWEEP_ENABLED` | `true` (tests can disable) | mount the retention sweeper `@Cron` |

## 4. Run the gates (must all be green before the stage reports success)

```bash
pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build
```

## 5. Test matrix (black-box API + web component) — maps to the user stories

API specs are black-box over a booted Nest app (`apps/api/test/helpers.ts`), the
SFU mocked at `MediaServerPort`, the realtime gateway overridden with the recording
`SessionRealtimePort` adapter, and the 010/014/011-012 ports bound to stubs.

| Spec file (apps/api/test/) | Proves | Slice |
|---|---|---|
| `us1-chat-room-history.spec.ts` | post a room message → delivered (recording adapter) + in history; a guest author is attributed; history retrievable by a later joiner; empty/over-length rejected (FR-004); media plane unaffected | **MVP** |
| `us2-chat-announcements.spec.ts` | host announcement reaches the room + recorded; non-permitted announce **blocked** + recorded denied (default-deny); template-default announce mode (host-only) applied | **MVP** |
| `us3-chat-private-matrix.spec.ts` | host↔assistant & (per policy) host↔participant / assistant↔participant delivered to parties only; **participant↔participant blocked by default** + recorded denied; **client-bypass** (forbidden recipient via raw call) refused server-side; non-party never sees it | **V1**, critical-path |
| `us4-chat-pin-canned.spec.ts` | pin/unpin/replace recorded with before/after; pinned cleared when target tombstoned; canned/compliance prompt sends as an ordinary recorded message; safe defaults when no template set | **V1** |
| `us5-chat-file-link.spec.ts` | a message carries a `fileRef`; recipient access resolved via the **FileLinkPort stub** (no access granted by the chat link); tombstone clears `fileRef` | **V1** |
| `us6-chat-retention-tombstone.spec.ts` | configure a short window (RetentionPolicyPort stub) → sweeper tombstones due messages (body+fileRef cleared, metadata retained) **exactly once**; **idempotent** across re-runs/overlapping ticks; safe default when no policy; **legal-hold suppresses**; retention deletion recorded | **V1**, critical-path |
| `us7-chat-moderation.spec.ts` | permitted role deletes → tombstoned + recorded; non-permitted delete **blocked** + recorded; **admin "hard" delete still tombstones** (record never erased); self-delete tombstoned; re-delete idempotent | **V1**, critical-path |
| `us8-chat-export.spec.ts` | compliance role exports → author/timestamp/scope/recipient-scope per message; tombstoned shown as deleted with metadata; private included for the compliance role only; export recorded (`chat.exported`); **non-permitted export denied** + recorded (the RBAC guard's `access.denied`, not a chat-specific event); export of all-tombstoned not empty | **V1**, critical-path |
| `chat-tenant-isolation.spec.ts` | cross-org/cross-meeting read/post/moderate/export → `NOT_FOUND`; a non-party private retrieval returns only own party rows | all, critical-path |
| `chat-audit-coverage.spec.ts` | every trust-relevant action present in the audit trail with actor/target/action/before-after/timestamp/correlationId; **ordinary room message NOT audited** (history, not audit); append-only (no edit/delete of records via the app) | all, critical-path |
| `chat-history-fallback.spec.ts` | with the realtime port a no-op, sends still persist + history is authoritative; reconcile-by-id does not duplicate/lose (SC-002) | MVP |

Web component specs (apps/web/src, Vitest + @testing-library/react, MSW from the
OpenAPI contract; no live socket):

| Spec file | Proves |
|---|---|
| `pages/session/chat-panel.test.tsx` | room/announcement/private tabs render by role; compose validates empty/over-length; tombstoned shows as "deleted"; pinned area renders |
| `pages/session/chat-a11y.test.tsx` | message list keyboard-operable; live region announces new messages/announcements; scope has a **non-color** cue; en+hi strings (FR-030) |
| `hooks/use-chat.test.ts` | TanStack Query history/mutations; a `chat:*` socket delta invalidates the cache (the 005 cache-invalidation pattern) |

Admin (apps/admin/src): a read-only compliance **export** affordance on the session
view (`pages/sessions/…`) — gated to the export permission; MSW-mocked.

## 6. Manual smoke (optional, realtime on)

With `SESSION_REALTIME_ENABLED=true`, two browser sessions joined to the same live
room (after admission + media join from 003/004): post a room message in one → it
appears in the other; host posts an announcement → both see it marked distinctly; a
participant DM to another participant is refused; host pins a message → it stays
visible; host deletes a message → it shows as deleted in both. Then disable the
sweeper-suppressing legal hold and advance the clock past the retention window in a
test to observe tombstoning — retention is **not** exercised by clicking (it is
server-scheduled, Article X).

## 7. Critical-path emphasis (Article XV)

Mark as critical-path with negative tests: the **private-matrix default-deny** (incl.
client bypass), the **tombstone-not-erase invariant** across retention **and**
moderation (incl. admin hard delete), **retention idempotency** (re-run/missed/
overlapping tick + legal-hold suppression), **export authorization** (default-deny +
private-to-compliance-only), **audit coverage + append-only**, and **tenant
isolation**. These are the compliance spine of the feature.
