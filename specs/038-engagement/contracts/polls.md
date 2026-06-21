# Contract — Polls / quizzes (US1; FR-001…FR-004)

All routes `@Public()` on `EngagementController` (`@Controller('session')`). The session token (002 `guest_session` / `meeting_host`) is verified in-handler; host-vs-participant authz comes from the token. A vote is an append-only ledger row; lifecycle transitions are per-row CAS. While OPEN, no `isCorrect` and no tally are disclosed (FR-004).

Base path: `/session/{meetingId}/polls`

## `GET /session/{meetingId}/polls` — list (`@Public`)

Reads the room's polls (OPEN + CLOSED). The session token is the `Authorization: Bearer <token>`.

**Response 200** (`PollListDto`): `{ meetingId, polls: PollDto[] }`. `PollDto` = `{ pollId, meetingId, kind: 'POLL'|'QUIZ', state: 'DRAFT'|'OPEN'|'CLOSED', prompt, options: PollOptionDto[], totalVotes?, hasVoted?, createdAt }`. `PollOptionDto` = `{ optionId, label, ordinal, voteCount?, isCorrect? }`. **`voteCount`/`isCorrect`/`totalVotes` are present ONLY when the poll is CLOSED** (FR-004). `hasVoted` reflects THIS caller's identity.

**Errors:** token `meetingId`/org ≠ path → **404 NOT_FOUND**.

## `POST /session/{meetingId}/polls` — open (host-only, default-deny)

**Request** (`OpenPollDto`):

| Field | Type | Rules |
| --- | --- | --- |
| `sessionToken` | string | required; the host `meeting_host`/assistant JWT |
| `kind` | `'POLL' \| 'QUIZ'` | required |
| `prompt` | string (1–1000) | required; free text — never audited |
| `options` | `OpenPollOptionDto[]` | required; 2..10. Each `{ label: string(1–500), isCorrect?: boolean }` (`isCorrect` honored for QUIZ only) |

**Response 201** (`PollDto`) — created `state: "OPEN"`; options carry no `isCorrect`/tally while OPEN.

**Errors:** non-host caller → **403 ENGAGEMENT_NOT_PERMITTED** (+ audited `engagement.action_denied`, `attemptedAction: "poll_open"`); bad body → **400 VALIDATION_FAILED**; token org/meeting mismatch → **404**. Audited `poll.opened` (kind + optionCount — never the prompt/labels). Realtime `pollState` push (no `isCorrect`).

## `POST /session/{meetingId}/polls/{pollId}/close` — close (host-only, default-deny)

**Request** (`ClosePollDto`): `{ sessionToken }`.

**Response 200** (`PollDto`) — `state: "CLOSED"`, now with `totalVotes`, each option's `voteCount`, and (for a quiz) the revealed `isCorrect`.

**Behavior:** per-row CAS `updateMany({ where: { id, state: 'OPEN' }, … })`; `count !== 1` → **409 POLL_NOT_OPEN** (already closed / not open). Audited `poll.closed` (kind + totalVotes + the per-option tally — the audited aggregate; per-vote rows are NOT audited). Realtime `pollState` + `pollResults` push.

**Errors:** non-host → **403 ENGAGEMENT_NOT_PERMITTED** (audited `engagement.action_denied`, `poll_close`); unknown/foreign poll → **404**.

## `POST /session/{meetingId}/polls/{pollId}/votes` — cast one vote (participant)

**Request** (`CastVoteDto`): `{ sessionToken, pollOptionId }` (the chosen option of THIS poll).

**Response 201** (`PollDto`) — `hasVoted: true`. The chosen option stays **private** (no per-caller choice is projected; the live tally is hidden until CLOSED).

**Behavior:** accepted only while `state === 'OPEN'` (else **409 POLL_NOT_OPEN**). The `PollVote` insert is keyed `@@unique(pollId, voterResolvedIdentityKey)`; a duplicate → caught `P2002` → **409 ALREADY_VOTED**. A vote is neither audited nor pushed (the closed tally is the audited aggregate).

**Errors:** `pollOptionId` not on THIS poll → **404 NOT_FOUND** (never cross-poll); token org/meeting mismatch → **404**.

## Authorization matrix (negative tests)

| Caller token | list | open / close | vote |
| --- | --- | --- | --- |
| Host (`meeting_host`) / host-delegated assistant | ✅ | ✅ | ✅ |
| Participant (`guest_session`) | ✅ | ❌ 403 ENGAGEMENT_NOT_PERMITTED (audited) | ✅ (once) |
| Cross-org / mismatched token | ❌ 404 | ❌ 404 | ❌ 404 |
