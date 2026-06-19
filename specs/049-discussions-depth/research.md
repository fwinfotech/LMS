# Research: Discussions Depth — DM, Threads & Moderation

**Feature ID:** `049-discussions-depth`

Brief record of the key decisions made designing the slice, and the alternatives weighed. This slice
extends the **built** 022 forum (flat `DiscussionThread` + `DiscussionPost`, hard `take` caps, no
events) into a full collaboration surface: nested replies, cursor pagination, direct messaging,
moderation, author edit/delete, and the reply/mention/DM notification wiring 033 consumes. Several
entries note where the design deliberately narrowed the source prompt's scope.

## Decisions

### D1 — Nested replies via a self-referential `parentPostId` + a stored, capped `depth`
022's `DiscussionPost` is flat (thread + `createdAt` only). **Chosen:** add a nullable
`parentPostId` self-reference and a stored integer `depth` (0 for a top-level post). A reply's `depth`
is `min(parent.depth + 1, maxDepth)`; at the cap the reply **re-parents to its deepest in-bounds
ancestor** rather than nesting further (FR-002), so the tree is bounded and renderable.
**Alternative:** a materialized-path / `ltree` ancestry string, or a closure table.
**Why:** the cap is small and fixed (default 3, per Clarifications), so a single `parentPostId` +
`depth` column answers both "who is my parent" and "am I at the cap" with no recursive read; the whole
thread is fetched in one tenant+thread-scoped query and the tree is assembled in memory. A
materialized path or closure table is justified only for deep/unbounded trees, which the cap forbids.

### D2 — `maxReplyDepth` is per-organization config, resolved server-side, default 3
The Clarifications fix nesting at **3 levels, configurable per org**. **Chosen:** a single
`DiscussionSettings` row per tenant carrying `maxReplyDepth` (default 3), `dmScope`
(`share_course | org`), and `editWindowMinutes` (default 15) — the three Clarification knobs in one
small aggregate. Absent a row, code falls back to the documented defaults (fail-safe).
**Alternative:** three separate config tables, or hard-coded constants.
**Why:** the three knobs are all per-org discussion policy and read together on every
reply/DM/edit; one row keyed by `(tenantId)` is the least surface. Hard-coding would violate the
Clarifications' "configurable per organization" requirement.

### D3 — Cursor pagination replaces 022's hard `take` caps (no silent ceiling)
022 reads `take: 100` threads / `take: 500` posts with **no continuation** — content beyond the cap is
silently dropped (FR-003 / SC-001 forbid this). **Chosen:** keyset (seek) pagination on a stable
`(createdAt, id)` tuple, exposed as an **opaque base64 cursor** (`{ createdAt, id }`), with a bounded
`limit` (default 50, max 100) and a `nextCursor` in the response. Threads/inbox page newest-first;
posts within a thread page oldest-first (FR-001 stable order). **Alternative:** offset/`skip`
pagination, or keeping the cap.
**Why:** keyset is stable under concurrent inserts (FR-003 "no item skipped or shown twice for a given
continuation marker") and O(limit) regardless of depth into the list, where `OFFSET` degrades and can
skip/repeat rows as content is added. The `(createdAt, id)` tie-break makes the order total even when
two rows share a timestamp. A small shared `encodeCursor`/`decodeCursor` helper is introduced (none
exists in the codebase yet).

### D4 — DM as `DirectConversation` + `ConversationParticipant` + `DirectMessage` (one-to-one)
**Chosen:** a `DirectConversation` (tenant-scoped) with exactly two `ConversationParticipant` rows
(each carrying that member's `lastReadAt` and an `archivedAt`), and `DirectMessage` rows. A canonical
`participantKey = sorted(memberA, memberB).join(':')` is unique per `(tenantId, participantKey)` so a
re-send between the same pair **continues** the existing conversation instead of forking a new one
(FR-004). **Alternative:** model DMs as a special `DiscussionThread.kind = 'dm'` reusing posts.
**Why:** DMs have no course scope, a fixed two-participant set, per-participant read state, and a
privacy rule that course threads do not — overloading the course-scoped thread aggregate would force
`courseId` to be nullable and leak forum-access logic into DM reads. A dedicated aggregate keeps the
two surfaces' invariants separate (FR-005, FR-014). One-to-one only; group DM is out of scope
(Assumptions).

### D5 — DM contactability is a server-side policy, default share-a-course, configurable to org-wide
The Clarifications fix eligibility to **members who share a course context**, configurable per org to
**any-two-members-of-the-org**, evaluated **server-side on every send** and **fail-closed** when no
override is set (FR-007). **Chosen:** a `DmContactabilityPolicy.canMessage(actor, target)` use-case
helper: under `share_course` it asks `EnrollmentsService` whether the two members co-occur in any
course (as co-enrolled learners, or learner↔owning-instructor); under `org` it checks only same-tenant.
A refused send creates **no** conversation and **no** message. **Alternative:** precomputed contact
lists, or trusting a client-supplied "allowed" flag.
**Why:** the rule must be re-evaluated on every send (membership changes over time) and must fail
closed for minors' safety; a per-send check against the live enrollment graph is the only correct
place. A cached contact list (Art. VIII) is a possible later optimization, never the source of truth.

### D6 — Moderation = soft hidden/removed state + retained original + a `ModerationAction` log; restore supported
022 has no hidden/deleted state. **Chosen:** add `hiddenAt`/`removedAt`/`editedAt` columns plus a
`deletedAt` soft-delete (Art. IX default) to posts and direct messages; a moderator hide/remove sets
the state but **retains `body`** (the original content is never destroyed, FR-009), replacing the
shown body with a **tombstone** in reads for ordinary members while the structure (children, ordering)
is preserved (FR-010). Each hide/remove/restore writes a `ModerationAction` row **and** an append-only
`AuditRecord` via the `AUDIT_RECORD` port (FR-016). Restore clears the state (FR-016).
**Alternative:** hard-delete moderated content, or store only the audit record.
**Why:** retention-for-review and reversibility are explicit requirements; a hard delete cannot be
reviewed or restored. The `ModerationAction` row is the queryable moderation history; the `AuditRecord`
is the tamper-evident, append-only legal trail (Art. II/IX) — the two serve different readers and both
are required.

### D7 — Author edit only within a configurable window (default 15 min); delete any time; markers
The Clarifications fix an editable window of **15 minutes after posting, configurable per org**, after
which the item is delete-only (FR-010). **Chosen:** the edit use-case asserts
`now - createdAt <= editWindowMinutes` (from `DiscussionSettings`, D2) and sets `editedAt`; an
out-of-window edit raises a typed `EditWindowClosedError` (409). Author delete is allowed at any time
and sets `removedAt` + a tombstone (structure preserved). **Alternative:** an unbounded edit window,
or destroying the row on delete.
**Why:** the window is a fixed Clarification; a tombstone (not a hard delete) keeps a reply's children
attached (FR-010 "preserves thread structure"). The 409 is the honest "this state transition is no
longer allowed" signal (Art. X).

### D8 — Abuse reports: one report per `(reporter, item)`; surfaced to the item's moderators
**Chosen:** an `AbuseReport` row carrying `reporterId`, the polymorphic reported item
(`targetType ∈ {post, direct_message}` + `targetId`), a `reason`, and a `status`
(`open | resolved | dismissed`), with a unique `(tenantId, reporterId, targetType, targetId)` so a
member cannot inflate a report by re-submitting (FR-011). Resolution writes an `AuditRecord` (FR-016).
**Alternative:** a free counter incremented per click, or no dedup.
**Why:** the unique constraint is the race-safe dedup (mirrors 016's swallowed-P2002 pattern) and the
direct enforcement of "cannot report the same item repeatedly". A counter would be inflatable.

### D9 — Moderator authority reuses 022's `assertParticipant` staff signal; DMs add an org-admin-only rule
**Chosen:** for course content, a moderator is the **owning instructor** of the course or an
**org-admin** (`atLeast(role, 'org_admin')`) — exactly the `staff` flag 022's `assertParticipant`
already returns. For DMs (no course owner), only an **org-admin** may moderate, and only under policy
(FR-005's lawful-moderator carve-out). **Alternative:** a new `moderator` role or a moderator
assignment table. **Why:** the spec defines moderators as "the owning instructor for their course's
discussions and org admins org-wide" — both are already derivable from 008's role + course ownership;
a net-new role/table adds an assignment surface with no consumer in this slice.

### D10 — Reply/mention/DM events go to the 003 outbox; 033's subscriber owns delivery (no direct notify)
022 left notifications unwired. **Chosen:** emit `DiscussionReplyAdded`, `DiscussionUserMentioned`, and
`DirectMessageSent` to the transactional outbox (via `appendToOutbox` in the same write tx), each
carrying the recipient id(s) and a stable source id. **033's** single `NotificationOutboxSubscriber`
maps them to the existing optional `discussion_social` category and delivers them off the request path
(FR-012, FR-013). This feature **never** calls `NotificationsService.notify` directly.
**Alternative:** call `notify()` inline from the reply/DM use-case.
**Why:** Art. XIV mandates a single subscriber owner and forbids producers calling other features
directly; the outbox also gives at-least-once + the dedup that makes SC-006 ("notified exactly once per
event") hold on redelivery. `discussion_social` already exists in 033's category set, so no new
category is needed — only the three new event types are added to the outbox.

### D11 — Mentions are parsed server-side and resolved to access-eligible participants only
**Chosen:** the reply/post body is scanned for explicit `@<handle>` tokens at write time; each resolves
to an account that is itself a participant of the same course (re-using `assertParticipant`/enrollment),
and only eligible, distinct mentions raise a `DiscussionUserMentioned` event (FR-012). A mention of a
non-participant is dropped (no notification, no leak). **Alternative:** trust a client-supplied list of
mentioned ids. **Why:** resolving server-side prevents a client from notifying (or revealing the
existence of) someone who cannot see the content (FR-012 "access-eligible participants only").

### D12 — Content limits and validation reuse 022's caps at the boundary
**Chosen:** reply/DM/edit bodies reuse the existing `≤ 10000` body cap and report `reason ≤ 1000` via
`class-validator` DTOs under the global `ValidationPipe` (Art. XVIII intent), consistent with 022's
existing limits (FR-015). **Alternative:** a Zod boundary. **Why:** these are internal authenticated
requests (not untrusted external webhooks), so `ValidationPipe` is the established pattern here, matching
022; a Zod boundary is reserved for third-party payloads.

## Open follow-ups (carried, not blocking)
- A cached DM contactability list / read-replica for the eligibility check if the per-send enrollment
  lookup becomes hot (D5, Art. VIII).
- Group (n-way) direct messages, typing indicators, and read receipts beyond a per-conversation
  `lastReadAt` (D4) — out of scope this release.
- Temporary mutes / posting rate-limits / a moderation queue UI beyond hide/remove/restore + reports
  (Assumptions) — deferred.
- A `DiscussionPostHidden`/`Restored` outbox event if a downstream consumer (e.g. analytics) needs the
  moderation signal (D6, D10). (inferred)
- Materialized-path/closure-table ancestry if a future release raises the depth cap meaningfully (D1).
