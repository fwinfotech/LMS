# Quickstart: In-session Engagement (038)

How to exercise feature 038 locally against its REAL endpoints. The live surface is the `@Public()` `/session/{meetingId}/…` control plane (no `@OrgScoped` — the 004/005/027 precedent); the only org-scoped surface is the staff post-session read. No live SFU is needed (realtime is the `SESSION_REALTIME_PORT` no-op in tests). References [data-model.md](./data-model.md), [contracts/](./contracts/README.md), and the [plan](./plan.md).

## Prerequisites

- Postgres dev cluster up on `localhost:5434` (Postgres.app, see `memory/local-db-setup.md`).
- From repo root: `pnpm install` (regenerates the Prisma client).
- `export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"` for DB-hitting commands.

## 1. Apply the additive migration

```bash
pnpm --filter @repo/database migrate:dev -- --name 038_engagement
```
Adds `Poll`, `PollOption`, `PollVote`, `QaQuestion`, `QaUpvote`, `ReactionWindow` + the `PollKind`/`PollState`/`QaQuestionState`/`ReactionKind` enums + the `Organization` back-relations, plus the append-only `DO $$` block for `poll_vote`/`qa_upvote` (also mirrored into `prisma/migrations-extra/append_only.sql`). Verify additivity:
```bash
pnpm --filter @repo/database exec prisma migrate status
```

## 2. Configure env (safe dev defaults)

Both keys (in `apps/api/src/config/env.ts`) have safe defaults:
```
REACTION_WINDOW_SEC=5        # the reaction-aggregate window length (seconds)
REACTION_MAX_PER_WINDOW=5    # per-identity reactions per window before 429 REACTION_RATE_LIMITED
```

## 3. Regenerate the API contract + client

```bash
pnpm --filter @repo/api-client generate   # runs openapi:emit first, then regenerates packages/api-client/src/schema.ts
```
The contract IS this document (Article XI); the frontends consume the regenerated `@repo/api-client` only (Article XIX). Commit `packages/api-client/src/schema.ts`.

## 4. Polls / quizzes (US1)

The session token is the 002 `guest_session` (participant) or `meeting_host`/assistant (host) JWT, passed in the body (`sessionToken`) and, for the room reads, as `Authorization: Bearer <token>`.

1. **Host opens a poll** — `POST /session/{meetingId}/polls` `{ sessionToken, kind: "POLL", prompt, options: [{ label }, { label }] }` (2..10 options) → **201** `PollDto` (`state: "OPEN"`). A host quiz adds `kind: "QUIZ"` and `isCorrect: true` on the right option.
2. **Participant lists polls** — `GET /session/{meetingId}/polls` (Bearer = participant token) → `PollListDto`. While OPEN: **no `isCorrect`, no `voteCount`, no `totalVotes`** (FR-004).
3. **Participant votes once** — `POST /session/{meetingId}/polls/{pollId}/votes` `{ sessionToken, pollOptionId }` → **201** `PollDto` (`hasVoted: true`; the chosen option stays private).
4. **Host closes the poll** — `POST /session/{meetingId}/polls/{pollId}/close` `{ sessionToken }` → **200** `PollDto` (`state: "CLOSED"`, now with `totalVotes` and each option's `voteCount` + quiz `isCorrect` revealed).

**Guard / negative cases**
- A participant token on `POST …/polls` (open) or `…/close` → **403 ENGAGEMENT_NOT_PERMITTED** + an audited `engagement.action_denied` (FR-001, default-deny).
- A second vote by the same identity → **409 ALREADY_VOTED** (FR-002, the `@@unique` ledger).
- A vote on a `CLOSED` (or `DRAFT`) poll → **409 POLL_NOT_OPEN** (FR-003).
- A `pollOptionId` from another poll → **404 NOT_FOUND** (never cross-poll).

## 5. Q&A (US2)

1. **Participant asks** — `POST /session/{meetingId}/questions` `{ sessionToken, body }` → **201** `QaQuestionDto` (`state: "OPEN"`, `upvoteCount: 0`).
2. **List questions** — `GET /session/{meetingId}/questions` (Bearer) → `QaQuestionListDto`, ordered by `upvoteCount` desc then newest; each carries `hasUpvoted` for the caller.
3. **Participant upvotes** — `POST /session/{meetingId}/questions/{questionId}/upvote` `{ sessionToken }` → **200** `QaQuestionDto` (`upvoteCount` +1, `hasUpvoted: true`). A duplicate by the same identity → **409 ALREADY_UPVOTED** (FR-005).
4. **Host answers** — `POST /session/{meetingId}/questions/{questionId}/answer` `{ sessionToken, answerText }` → **200** `QaQuestionDto` (`state: "ANSWERED"`, `answerText` present). **Host dismisses** — `POST …/dismiss` `{ sessionToken }` → `state: "DISMISSED"`.

**Guard / negative cases**
- A participant token on `…/answer` or `…/dismiss` → **403 ENGAGEMENT_NOT_PERMITTED** + audited `engagement.action_denied`.
- Answering/dismissing a non-`OPEN` question → **409 QUESTION_NOT_OPEN** (per-row CAS).

## 6. Reactions (US3)

1. **Participant reacts** — `POST /session/{meetingId}/reactions` `{ sessionToken, reaction: "CLAP" }` (vocabulary: `THUMBS_UP | HEART | CLAP | LAUGH | SURPRISED | CONFUSED`) → **200** `ReactionReceiptDto` `{ reaction, windowCount, windowStartedAt }`. Repeated reactions in the same window increment `windowCount`.
2. **Rate limit** — past `REACTION_MAX_PER_WINDOW` reactions of one kind by one identity inside a window → **429 REACTION_RATE_LIMITED** (FR-006). No per-participant row is ever written — only the `(session, reaction, window)` aggregate.

## 7. Staff post-session read (the only `@OrgScoped` surface)

`GET /orgs/{orgId}/meetings/{meetingId}/engagement` — `@RequirePermission('engagement:manage')` (Owner/Admin org-wide; Host own-scope via `Meeting.hostAccountId`). Bearer = the staff session token (001).

- Returns `EngagementSummaryDto` `{ meetingId, polls[], questions[], reactions[] }`. CLOSED polls carry full results; OPEN polls do not. `reactions` are per-window aggregates (counts only).
- An **AUDITOR** is denied (does not hold `engagement:manage`).
- A **foreign `:orgId` / `:meetingId`** (cross-org, or a HOST reading a meeting they do not host) → **404 NOT_FOUND** (tenant isolation + own-scope, FR-007).

## 8. Verify the append-only + audit guarantees

- A raw `UPDATE`/`DELETE` of a `poll_vote` or `qa_upvote` row is **refused at the DB level** (the `audit_append_only()` triggers) — proven by `INV-ONE-VOTE-PER-IDENTITY (append-only)` and `INV-QA-IDEMPOTENT (append-only)`.
- `poll.opened`/`poll.closed` (the closed tally is the audited aggregate; per-vote rows are NOT audited), `qa.question_asked`/`qa.answered`/`qa.dismissed`, and `reaction.window_aggregated` (counts only) each write a PII-free audit event. No `prompt`/`label`/`body`/`answerText` ever appears in a payload (FR-008).

## 9. Run the gates

```bash
export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"
pnpm -r typecheck && pnpm -r lint && pnpm -r build
pnpm --filter @repo/api test -- engagement   # the targeted specs below
```
Targeted spec files: `apps/api/test/engagement.e2e.spec.ts` (all invariants), `apps/api/test/engagement-audit-catalog.spec.ts` (the 7-action catalog + PII-free builders + recorder allowlist), with `apps/api/test/engagement-helpers.ts` minting the host/participant tokens + a live session.
