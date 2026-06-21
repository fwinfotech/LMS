# Phase 1 — Data Model: In-session Engagement (038)

All changes are **additive** to `packages/database/prisma/schema.prisma` (one migration `038_engagement`). **No existing model is altered** except `Organization`, which gains additive back-relations only. The feature OWNS six models: four MUTABLE lifecycle/aggregate rows (`Poll`, `PollOption`, `QaQuestion`, `ReactionWindow`) and two APPEND-ONLY ledgers (`PollVote`, `QaUpvote`). Conventions match the existing schema: uuid PK `@default(uuid())`, `organizationId String` tenant column + `Organization` relation (`onDelete: Cascade`), denormalized `meetingId`/`mediaSessionId`, `createdAt`/`updatedAt`, `correlationId` carried on every authored row.

**Tenant scoping rule (Article VII / FR-007):** every owned model carries `organizationId`. All six are registered in `TENANT_OWNED_MODELS` (`packages/database/src/tenant.ts:364-369`). The **live participant/host writes run OUTSIDE any HTTP member request** (a `@Public` guest/host session token has no `@OrgScoped` membership), so they go through the **raw `PrismaClient`** with an explicit `organizationId` filter resolved from the verified token's org claim (the 004/005/027 split). Only the **staff post-session read** (`EngagementAdminController`) is `@OrgScoped` and reads via `TenantPrismaService`. A foreign org/id is therefore **404 by construction**.

**MUTABLE vs APPEND-ONLY (the plan's central data decision):** `Poll`/`PollOption`/`QaQuestion`/`ReactionWindow` are intentionally mutable — lifecycle transitions are **per-row CAS** (`updateMany … where state='OPEN'`, count checked) and the reaction count is an **atomic increment** (idempotent upsert). `PollVote`/`QaUpvote` are **append-only ledgers** — never updated or deleted (DB `audit_append_only()` triggers, the `hand_raise_event` + `abuse_report_event` precedent), each carrying a `@@unique` one-per-identity constraint that turns a duplicate into a caught `P2002` → `409`.

**Audit PII-freeness (Article XIV / FR-008):** `Poll.prompt`, `PollOption.label`, `QaQuestion.body`, and `QaQuestion.answerText` are PII-bearing free text. They ride the REST/realtime body, but are **NEVER** copied into an audit payload — the engagement event constructors structurally omit them (see [research.md](./research.md) R-AUDIT).

---

## 1. Enums (additive)

```prisma
/// A poll's kind (FR-001/FR-004). A QUIZ marks correct options revealed only on
/// CLOSE; a POLL has no correct answer.
enum PollKind {
  POLL // an opinion poll — no correct answer
  QUIZ // a quiz — PollOption.isCorrect is revealed only on CLOSED (FR-004)
}

/// A poll's lifecycle (FR-003). DRAFT → OPEN → CLOSED. A vote is accepted only
/// while OPEN; per-row CAS guards each transition.
enum PollState {
  DRAFT // created but not yet open for voting
  OPEN // accepting votes (FR-003)
  CLOSED // closed — results + (for a quiz) correct answers revealed (FR-004)
}

/// A Q&A question's lifecycle (FR-005). OPEN → ANSWERED | DISMISSED via per-row CAS.
enum QaQuestionState {
  OPEN // asked; awaiting a host answer
  ANSWERED // the host answered it
  DISMISSED // the host dismissed it
}

/// The fixed reaction vocabulary (FR-006). Reactions are ephemeral + rate-limited;
/// only per-window aggregates are persisted.
enum ReactionKind {
  THUMBS_UP
  HEART
  CLAP
  LAUGH
  SURPRISED
  CONFUSED
}
```

The wire enums in `apps/api/src/media/dto/engagement.dto.ts` (`POLL_KINDS`, `POLL_STATES`, `QA_QUESTION_STATES`, `REACTION_KINDS`) mirror these exactly and are the OpenAPI-exposed values.

---

## 2. `Poll` — one host-authored poll/quiz on a live session (US1; FR-001/FR-003/FR-004)

```prisma
model Poll {
  id             String @id @default(uuid())
  organizationId String // tenant boundary (FR-007)
  meetingId      String // denormalized for the room query
  mediaSessionId String

  kind   PollKind  @default(POLL)
  state  PollState @default(OPEN)
  prompt String // the question text (free text — never audited, FR-008)

  openedByAccountId String?   // the host who authored it (a guest can never open a poll)
  openedAt          DateTime? // set when the poll first enters OPEN
  closedByAccountId String?
  closedAt          DateTime? // set on CLOSED (terminal)

  correlationId String
  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  options      PollOption[]
  votes        PollVote[]

  @@index([organizationId, meetingId, state, createdAt]) // room render — current polls
  @@index([mediaSessionId, state, createdAt])
  @@map("poll")
}
```

- **Role:** the lifecycle parent for a poll or quiz. Created already `OPEN` by `openPoll` (`state` default is `OPEN`); never `DRAFT` in the shipped open path.
- **Lifecycle (CAS):** `OPEN → CLOSED` only, via `updateMany({ where: { id, state: 'OPEN' }, data: { state: 'CLOSED', … } })` — a non-`OPEN` poll yields `count !== 1` → `409 POLL_NOT_OPEN`. Terminal at `CLOSED`.
- **Key invariants:** `prompt` is never audited (rides the body only, FR-008); `state` gates voting (FR-003); on `CLOSED` the projection reveals tally + quiz answers (FR-004). Tenant-scoped + session-scoped.

## 3. `PollOption` — one selectable option of a Poll (FR-001/FR-004)

```prisma
model PollOption {
  id             String @id @default(uuid())
  organizationId String // tenant boundary (denormalized)
  pollId         String

  label     String  // the option text (free text — never audited, FR-008)
  ordinal   Int     // stable display order (0-based)
  isCorrect Boolean @default(false) // a quiz's correct option — revealed only on CLOSED (FR-004)

  createdAt DateTime @default(now())

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  poll         Poll         @relation(fields: [pollId], references: [id], onDelete: Cascade)
  votes        PollVote[]

  @@unique([pollId, ordinal]) // stable, gap-checked ordering per poll
  @@index([organizationId, pollId, ordinal])
  @@map("poll_option")
}
```

- **Role:** the fixed choice set (2..10 options, enforced by the DTO). `ordinal` is assigned 0-based at create from the request array order.
- **Key invariant (quiz no-leak, FR-004):** `isCorrect` is set only for a `QUIZ` (`false` for a `POLL`), and is **stripped from every read/realtime projection while the parent poll is OPEN** — disclosed only when the poll is `CLOSED`. This is the `INV-QUIZ-CORRECT-ANSWER-NO-LEAK` invariant.

## 4. `PollVote` — one identity's vote (APPEND-ONLY ledger; US1, FR-002)

```prisma
model PollVote {
  id             String @id @default(uuid())
  organizationId String // tenant boundary (FR-007)
  pollId         String
  pollOptionId   String

  voterResolvedIdentityKey String  // 'acct:<id>' | 'guest:<id>'
  voterAccountId           String?
  voterGuestIdentityId     String?
  voterParticipantId       String? // the voter's ParticipantMediaState row (if known)

  correlationId String
  createdAt     DateTime @default(now())

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  poll         Poll         @relation(fields: [pollId], references: [id], onDelete: Cascade)
  option       PollOption   @relation(fields: [pollOptionId], references: [id], onDelete: Cascade)

  @@unique([pollId, voterResolvedIdentityKey]) // ONE vote per identity per poll (FR-002)
  @@index([organizationId, pollId])
  @@index([organizationId, pollOptionId]) // per-option tally
  @@map("poll_vote") // MUST match the append-only trigger's unquoted identifier
}
```

- **APPEND-ONLY:** the `poll_vote_no_update` / `poll_vote_no_delete` triggers (`migrations-extra/append_only.sql:840-846`) call `audit_append_only()` — a raw `UPDATE`/`DELETE` is refused at the DB level (proven by `INV-ONE-VOTE-PER-IDENTITY (append-only)`).
- **Key invariant (one-vote, FR-002):** `@@unique(pollId, voterResolvedIdentityKey)` — a second vote by the same resolved identity is a caught `P2002` → `409 ALREADY_VOTED`. The chosen `pollOptionId` is private (only the voter's `hasVoted=true` is projected; the option choice is never disclosed). Per-vote rows are **never audited** — the `poll.closed` tally is the audited aggregate.

## 5. `QaQuestion` — one participant's Q&A question (MUTABLE lifecycle; US2, FR-005)

```prisma
model QaQuestion {
  id             String @id @default(uuid())
  organizationId String // tenant boundary (FR-007)
  meetingId      String // denormalized for the room query
  mediaSessionId String

  askerResolvedIdentityKey String  // 'acct:<id>' | 'guest:<id>'
  askerAccountId           String?
  askerGuestIdentityId     String?
  askerParticipantId       String?

  body  String          // the question text (free text — never audited, FR-008)
  state QaQuestionState @default(OPEN)

  answerText           String?   // the host's answer (set on ANSWERED — never audited)
  answeredByAccountId  String?
  answeredAt           DateTime?
  dismissedByAccountId String?
  dismissedAt          DateTime?

  upvoteCount Int @default(0) // denormalized; incremented in the same tx as a QaUpvote insert

  correlationId String
  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  upvotes      QaUpvote[]

  @@index([organizationId, meetingId, state, upvoteCount(sort: Desc)]) // room render — top questions
  @@index([mediaSessionId, state, createdAt])
  @@map("qa_question")
}
```

- **Role:** a participant-authored question with a host lifecycle. The room read orders by `upvoteCount` desc then `createdAt` asc (top, then newest).
- **Lifecycle (CAS):** `OPEN → ANSWERED` (sets `answerText`/`answeredByAccountId`/`answeredAt`) and `OPEN → DISMISSED`, each via `updateMany({ where: { id, state: 'OPEN' }, … })` — `count !== 1` → `409 QUESTION_NOT_OPEN`.
- **Key invariants:** `body` + `answerText` are never audited (FR-008); `upvoteCount` is the denormalized count kept in sync with the `QaUpvote` ledger inside the same transaction.

## 6. `QaUpvote` — one identity's upvote (APPEND-ONLY ledger; US2, FR-005)

```prisma
model QaUpvote {
  id             String @id @default(uuid())
  organizationId String // tenant boundary (FR-007)
  qaQuestionId   String

  voterResolvedIdentityKey String  // 'acct:<id>' | 'guest:<id>'
  voterAccountId           String?
  voterGuestIdentityId     String?

  correlationId String
  createdAt     DateTime @default(now())

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  question     QaQuestion   @relation(fields: [qaQuestionId], references: [id], onDelete: Cascade)

  @@unique([qaQuestionId, voterResolvedIdentityKey]) // ONE upvote per identity per question (FR-005)
  @@index([organizationId, qaQuestionId])
  @@map("qa_upvote") // MUST match the append-only trigger's unquoted identifier
}
```

- **APPEND-ONLY:** the `qa_upvote_no_update` / `qa_upvote_no_delete` triggers (`migrations-extra/append_only.sql:848-854`) refuse a raw `UPDATE`/`DELETE` (proven by `INV-QA-IDEMPOTENT (append-only)`).
- **Key invariant (one-upvote, FR-005):** `@@unique(qaQuestionId, voterResolvedIdentityKey)` — a duplicate upvote is a caught `P2002` → `409 ALREADY_UPVOTED`. The insert + the `QaQuestion.upvoteCount` increment run in one `$transaction`, so the denormalized count never drifts.

## 7. `ReactionWindow` — per-(session, reaction, window) aggregate (MUTABLE; US3, FR-006)

```prisma
model ReactionWindow {
  id             String @id @default(uuid())
  organizationId String // tenant boundary (FR-007)
  meetingId      String // denormalized for the room query
  mediaSessionId String

  reaction        ReactionKind
  windowStartedAt DateTime // the bucket start (floored to REACTION_WINDOW_SEC)
  count           Int      @default(0) // the aggregate reaction count for this window

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)

  @@unique([mediaSessionId, reaction, windowStartedAt]) // one aggregate row per window+reaction (FR-006)
  @@index([organizationId, meetingId, windowStartedAt])
  @@map("reaction_window")
}
```

- **Role:** the ONLY persisted form of a reaction. There is **no per-participant reaction row** — a reaction increments the count of the current time window only (`reaction-aggregate-only` invariant).
- **INTENTIONALLY MUTABLE (no append-only trigger):** the count is mutated via an atomic `upsert` keyed on the `@@unique(mediaSessionId, reaction, windowStartedAt)` (create with `count: 1` or `update: { count: { increment: 1 } }`). `windowStartedAt` is `floor(now / REACTION_WINDOW_SEC) * REACTION_WINDOW_SEC`.
- **Key invariant (PII-free by construction, FR-006/FR-008):** counts only, no identity is stored; the audited `reaction.window_aggregated` carries the kind + running count only. Rate-limiting (the `429`) is an in-memory per-identity token bucket in `ReactionService` — **not** a DB column (best-effort per-instance, the spec's non-functional note).

---

## 8. `Organization` back-relations (additive only)

```prisma
model Organization {
  // … existing fields/relations unchanged …
  polls           Poll[]
  pollOptions     PollOption[]
  pollVotes       PollVote[]
  qaQuestions     QaQuestion[]
  qaUpvotes       QaUpvote[]
  reactionWindows ReactionWindow[]
}
```

No other existing model is altered. `Meeting`/`MediaSession` are referenced by denormalized `meetingId`/`mediaSessionId` (resolved from the verified session token + the latest `MediaSession` for the occurrence) without a back-relation — engagement rows are queried by `(organizationId, mediaSessionId)` / `(organizationId, meetingId)`.

---

## 9. Migration & constraints

- One additive migration `packages/database/prisma/migrations/<ts>_038_engagement/`: the six tables + four enums + the `Organization` back-relations.
- **Non-declarative SQL (Article XVI):** the append-only `DO $$` block for `poll_vote` + `qa_upvote` (`*_no_update`/`*_no_delete` BEFORE triggers → `audit_append_only()`, guarded by `to_regclass`) is hand-appended to the migration tail AND to `prisma/migrations-extra/append_only.sql:825-857` (the deploy source of truth). The two `@@unique` ledger constraints are expressed declaratively in the schema (no partial `WHERE` needed, unlike 027).
- **Tenant registry:** the six model names are added to `TENANT_OWNED_MODELS` (`packages/database/src/tenant.ts`) so the tenant-scoping test's sorted/grouped assertions cover them.
- After the schema change: `pnpm --filter @repo/database migrate:dev -- --name 038_engagement`, regenerate the client (`postinstall`), then regenerate + commit the API contract (`pnpm --filter @repo/api-client generate`).
