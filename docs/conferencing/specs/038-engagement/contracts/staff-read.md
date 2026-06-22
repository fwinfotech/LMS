# Contract — Staff post-session engagement read (US1/US2/US3; FR-007)

The ONLY `@OrgScoped` surface of the feature (`EngagementAdminController`, `@Controller('orgs/:orgId')`, served by `EngagementAdminService` over `TenantPrismaService`). A staff member reviews a meeting's polls/quizzes (CLOSED ones with results), Q&A, and reaction aggregates.

Base path: `/orgs/{orgId}/meetings/{meetingId}/engagement`

## `GET /orgs/{orgId}/meetings/{meetingId}/engagement` — summary (`engagement:manage`)

`@OrgScoped()` + `@RequirePermission('engagement:manage')`. Auth = the Bearer **staff session token** (001). Owner/Admin read org-wide; a **HOST is own-scoped** — the meeting must be hosted by this actor (`Meeting.hostAccountId === actor.accountId`), else **404**.

**Response 200** (`EngagementSummaryDto`):

```jsonc
{
  "meetingId": "uuid",
  "polls": [ /* PollDto[] — CLOSED polls carry totalVotes + per-option voteCount + isCorrect; OPEN polls do not */ ],
  "questions": [ /* QaQuestionDto[] — ordered upvoteCount desc, then newest; answerText present when ANSWERED */ ],
  "reactions": [ /* ReactionWindowDto[] — { reaction, windowStartedAt, count } per window, ascending; counts only */ ]
}
```

- `polls` reuses `PollDto` (the same projection as the live read): the `voteCount`/`isCorrect`/`totalVotes` fields appear only for CLOSED polls (an OPEN poll's live tally is still hidden). `hasVoted` is omitted on this staff read.
- `questions` reuses `QaQuestionDto`; `hasUpvoted` is omitted on this staff read.
- `reactions` are PII-free per-window aggregates (`reaction-aggregate-only`).

**Errors:**
- Non-permitted role (Participant/Assistant, or **Auditor** — which does NOT hold `engagement:manage`) → **403 PERMISSION_DENIED**.
- A foreign `:orgId` (cross-org), or a HOST reading a meeting they do not host → **404 NOT_FOUND** (tenant isolation + own-scope, FR-007 — indistinguishable from nonexistent).

## Authorization matrix (negative tests)

| Actor | read |
| --- | --- |
| Owner / Admin | ✅ (org-wide) |
| Host | ✅ own meetings only (foreign meeting → 404) |
| Auditor | ❌ 403 PERMISSION_DENIED (read-only-Auditor invariant — not in the role's permission set) |
| Participant / Assistant | ❌ 403 PERMISSION_DENIED |
| Cross-org actor | ❌ 404 NOT_FOUND |
