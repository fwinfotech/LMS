# Contract — Reactions (US3; FR-006)

One `@Public()` route on `EngagementController`, served by `ReactionService`. Reactions are ephemeral (NO per-participant row), per-identity rate-limited, and persisted + audited as per-`(mediaSessionId, reaction, windowStartedAt)` AGGREGATES only.

Base path: `/session/{meetingId}/reactions`

## `POST /session/{meetingId}/reactions` — send a reaction (participant)

**Request** (`SendReactionDto`):

| Field | Type | Rules |
| --- | --- | --- |
| `sessionToken` | string | required; the reacting participant `guest_session`/`meeting_host` JWT |
| `reaction` | `ReactionKind` | required; one of `THUMBS_UP \| HEART \| CLAP \| LAUGH \| SURPRISED \| CONFUSED` (the fixed vocabulary) |

**Response 200** (`ReactionReceiptDto`): `{ reaction, windowCount, windowStartedAt }` — the running aggregate count of the current window (no identity).

**Behavior:**
- The window start is `floor(now / REACTION_WINDOW_SEC) * REACTION_WINDOW_SEC` (env `REACTION_WINDOW_SEC`, default 5s).
- **Rate limit (FR-006):** an in-memory per-instance token bucket keyed `identity:reaction:windowStart`. Beyond `REACTION_MAX_PER_WINDOW` (env, default 5) in one window → **429 REACTION_RATE_LIMITED**.
- **Persistence:** an atomic `upsert` on the `@@unique(mediaSessionId, reaction, windowStartedAt)` `ReactionWindow` (create with `count: 1` or `update: { count: { increment: 1 } }`). **No per-participant row** is ever written (`reaction-aggregate-only` invariant).
- **Audit:** `reaction.window_aggregated` (reaction kind + running count only — never an identity).
- **Realtime:** `reactionBurst` push (aggregate count only, no identity).

**Errors:** an out-of-vocabulary `reaction` → **400 VALIDATION_FAILED** (the `@IsIn(REACTION_KINDS)` DTO guard); token org/meeting mismatch, or no live `MediaSession` for the occurrence → **404 NOT_FOUND**.

## Notes

- Rate-limiting is **best-effort per-instance** at MVP (the spec's non-functional note); a cluster-safe limiter is a scale follow-up behind the unchanged `react()` seam.
- No reaction-read endpoint exists on the live surface — the staff post-session read ([staff-read.md](./staff-read.md)) returns the per-window aggregates (counts only).
