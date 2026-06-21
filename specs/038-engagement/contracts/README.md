# Contracts — In-session Engagement (038)

**OpenAPI-first** (Article XI). Every endpoint below is implemented in NestJS with `class-validator` DTOs + `@nestjs/swagger` decorators (`apps/api/src/media/engagement.controller.ts`, `engagement-admin.controller.ts`, DTOs in `apps/api/src/media/dto/engagement.dto.ts`); the OpenAPI 3.1 document is emitted to `apps/api/openapi.json` and the typed client regenerated into `packages/api-client/src/schema.ts` (`pnpm --filter @repo/api-client generate`). The frontends consume **`@repo/api-client` only** (Article XIX). **The machine-readable contract is the emitted document; this README is the human-readable per-feature excerpt.**

## Surfaces

| File | Surface | Auth | Permission / gate |
| --- | --- | --- | --- |
| [polls.md](./polls.md) | Polls/quizzes: list, open, close, vote | session token (in body / Bearer) | host-vs-participant from the **token**; open/close host-only (default-deny) |
| [qa.md](./qa.md) | Q&A: list, ask, upvote, answer, dismiss | session token (in body / Bearer) | host-vs-participant from the **token**; answer/dismiss host-only (default-deny) |
| [reactions.md](./reactions.md) | Reactions: send (rate-limited, aggregate-only) | session token (in body) | none — participant action; per-identity rate-limited |
| [staff-read.md](./staff-read.md) | Staff post-session engagement summary | Bearer session token (001) | **`@OrgScoped` + `engagement:manage`** (Owner/Admin org-wide, Host own-scope) |
| [errors.md](./errors.md) | Shared error codes + 403/404/409/429 semantics | — | — |

## Cross-cutting conventions

- **Two authorization regimes.** The live `/session/{meetingId}/…` routes are all `@Public()`; the session token (002 `guest_session` / `meeting_host`) is verified **in-handler** via `ModerationService.resolvePrincipal` (never `@OrgScoped` — a guest has no membership). Host-vs-participant authz comes from the token (`principal.isHostToken || callerIsAssistant`). The **only** RBAC-gated surface is the staff read (`/orgs/{orgId}/meetings/{meetingId}/engagement`, `engagement:manage`).
- **Default-deny (FR-001).** The host actions (open/close a poll, answer/dismiss a question) refuse a non-host caller with **403 ENGAGEMENT_NOT_PERMITTED** and record `engagement.action_denied` (attempted action + reason, never content). The participant actions (vote, ask, upvote, react) carry NO permission.
- **Tenant isolation (FR-007).** The live path scopes by `principal.organizationId` from the verified token; a token whose `meetingId`/org does not match the path → **404**. The staff read is `@OrgScoped` over `TenantPrismaService` (+ Host own-scope by `Meeting.hostAccountId`); a foreign `:orgId`/`:meetingId` → **404 by construction**.
- **Idempotency / invalid transitions (Article XII).** Votes/upvotes are append-only ledgers with a `@@unique` one-per-identity constraint — a duplicate is a caught `P2002` → **409 ALREADY_VOTED** / **409 ALREADY_UPVOTED**. Lifecycle transitions are per-row CAS (`updateMany … where state='OPEN'`) — a non-OPEN target → **409 POLL_NOT_OPEN** / **409 QUESTION_NOT_OPEN**, never silently coerced.
- **Quiz no-leak (FR-004).** While a poll is OPEN, `PollOption.isCorrect` and every tally are **stripped** from reads + realtime; revealed only when CLOSED.
- **Audit (FR-008, Article XIV).** Trust-relevant state changes emit through the 009 `AuditRecorder` with **no content** — `poll.opened`/`poll.closed` (closed carries the per-option tally + total; per-vote rows are NOT audited), `qa.question_asked`/`qa.answered`/`qa.dismissed`, `reaction.window_aggregated` (counts only), `engagement.action_denied`.
- **Realtime (FR-009).** Every committed write re-emits a push-only delta through `SESSION_REALTIME_PORT` (`pollState`, `pollResults`, `qaQuestion`, `reactionBurst`) — quiz `isCorrect` stripped from the state payload; no-op when realtime is disabled.
- **Validation.** Global `ValidationPipe` (whitelist + forbidNonWhitelisted + transform); a bad body/param → **400 VALIDATION_FAILED**.

## Permission used / added

| Permission | Roles | Mutating? | Privileged (MFA)? |
| --- | --- | --- | --- |
| `engagement:manage` (NEW) | Owner, Admin (org-wide), Host (own-scope) | Yes | No (Host holds it own-scope — the `session:moderate` / `attendance:manage` precedent) |

The Auditor does **not** hold `engagement:manage` (the read-only-Auditor invariant). The live host/participant actions use **no** permission — host-vs-participant authz is the session token.

## Error codes

| Code | HTTP | Meaning |
| --- | --- | --- |
| `ENGAGEMENT_NOT_PERMITTED` | 403 | A non-host caller attempted a host action (open/close/answer/dismiss); records `engagement.action_denied` |
| `ALREADY_VOTED` | 409 | A second vote by the same identity on a poll (FR-002) |
| `POLL_NOT_OPEN` | 409 | A vote on / close of a poll not in OPEN state (FR-003) |
| `ALREADY_UPVOTED` | 409 | A duplicate upvote by the same identity on a question (FR-005) |
| `QUESTION_NOT_OPEN` | 409 | An answer/dismiss of a non-OPEN question (FR-005) |
| `REACTION_RATE_LIMITED` | 429 | Per-identity reaction rate limit exceeded (FR-006) |

Existing reused: `NOT_FOUND` (404, tenant/own-scope/cross-poll), `VALIDATION_FAILED` (400), `PERMISSION_DENIED` (403, the staff-read RBAC gate).
