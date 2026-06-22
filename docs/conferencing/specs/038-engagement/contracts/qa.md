# Contract — Q&A (US2; FR-005)

All routes `@Public()` on `EngagementController`. The session token is verified in-handler; host-vs-participant authz comes from the token. An upvote is an append-only ledger row (one per identity per question); the lifecycle is per-row CAS. The question `body` and the `answerText` are free text — never audited (FR-008).

Base path: `/session/{meetingId}/questions`

## `GET /session/{meetingId}/questions` — list (`@Public`)

Reads the room's questions, ordered **by `upvoteCount` desc, then newest** (`createdAt` asc). Session token = `Authorization: Bearer <token>`.

**Response 200** (`QaQuestionListDto`): `{ meetingId, questions: QaQuestionDto[] }`. `QaQuestionDto` = `{ questionId, meetingId, body, state: 'OPEN'|'ANSWERED'|'DISMISSED', upvoteCount, answerText?, hasUpvoted?, createdAt }`. `answerText` is present only when `ANSWERED`; `hasUpvoted` reflects THIS caller's identity.

## `POST /session/{meetingId}/questions` — ask (any participant)

**Request** (`AskQuestionDto`): `{ sessionToken, body: string(1–1000) }`.

**Response 201** (`QaQuestionDto`) — `state: "OPEN"`, `upvoteCount: 0`. Audited `qa.question_asked` (id only — never the body). Realtime `qaQuestion` push.

**Errors:** bad body → **400 VALIDATION_FAILED**; token org/meeting mismatch → **404**.

## `POST /session/{meetingId}/questions/{questionId}/upvote` — upvote (participant)

**Request** (`UpvoteQuestionDto`): `{ sessionToken }`.

**Response 200** (`QaQuestionDto`) — `upvoteCount` +1, `hasUpvoted: true`.

**Behavior:** the `QaUpvote` insert (`@@unique(qaQuestionId, voterResolvedIdentityKey)`) + the `QaQuestion.upvoteCount` increment run in one `$transaction`. A duplicate by the same identity → caught `P2002` → **409 ALREADY_UPVOTED**. Realtime `qaQuestion` push.

**Errors:** unknown/foreign question → **404 NOT_FOUND**.

## `POST /session/{meetingId}/questions/{questionId}/answer` — answer (host-only, default-deny)

**Request** (`AnswerQuestionDto`): `{ sessionToken, answerText: string(1–2000) }`.

**Response 200** (`QaQuestionDto`) — `state: "ANSWERED"`, `answerText` present.

**Behavior:** per-row CAS `updateMany({ where: { id, state: 'OPEN' }, … })`; `count !== 1` → **409 QUESTION_NOT_OPEN**. Audited `qa.answered` (`{ state: OPEN } → { state: ANSWERED, upvoteCount }` — never the answer text). Realtime `qaQuestion` push.

**Errors:** non-host caller → **403 ENGAGEMENT_NOT_PERMITTED** (+ audited `engagement.action_denied`, `attemptedAction: "qa_answer"`); unknown/foreign question → **404**.

## `POST /session/{meetingId}/questions/{questionId}/dismiss` — dismiss (host-only, default-deny)

**Request** (`DismissQuestionDto`): `{ sessionToken }`.

**Response 200** (`QaQuestionDto`) — `state: "DISMISSED"`.

**Behavior:** per-row CAS OPEN → DISMISSED; `count !== 1` → **409 QUESTION_NOT_OPEN**. Audited `qa.dismissed` (PII-free). Realtime `qaQuestion` push.

**Errors:** non-host → **403 ENGAGEMENT_NOT_PERMITTED** (audited `engagement.action_denied`, `qa_dismiss`); unknown/foreign question → **404**.

## Authorization matrix (negative tests)

| Caller token | list | ask | upvote | answer / dismiss |
| --- | --- | --- | --- | --- |
| Host / host-delegated assistant | ✅ | ✅ | ✅ | ✅ |
| Participant | ✅ | ✅ | ✅ (once) | ❌ 403 ENGAGEMENT_NOT_PERMITTED (audited) |
| Cross-org / mismatched token | ❌ 404 | ❌ 404 | ❌ 404 | ❌ 404 |
