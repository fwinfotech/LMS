# Phase 0 Research: In-session Engagement (038)

Every key design decision actually taken by the shipped feature is recorded here with a decision, rationale, and the alternative rejected. The inputs are the spec's FR-001…FR-009 + the named invariants; these R-items are the concrete technical resolutions the plan, data-model, and contracts build on. Grounded in the merged code under `apps/api/src/media` and `packages/database`.

Conventions reused from the 004/005/027 control-plane precedents (so we do not rediscover them):

- The live in-session surfaces are `@Public()` `/session` routes; the **session token** (the 002 `guest_session` / `meeting_host` JWT) is verified **in-handler** by the service, never via `@OrgScoped`/`AuthGuard`. A guest has no org membership, so these routes cannot use `TenantPrismaService`.
- Cross-feature seams are PORTS with a default adapter; the realtime push seam is `SESSION_REALTIME_PORT` (bound in `MediaModule`, no-op in tests).
- Audit emission: typed `*-events.ts` constructors + a `*_ACTIONS` registry in `@repo/shared/src/audit.ts`; the API `AuditRecorder.KNOWN_ACTIONS` allowlist must include the new registry or every emit throws "Unknown audit action".

---

## R-MODULE — No new NestJS module; land entirely inside `MediaModule`

**Decision.** All controllers, services, the audit-event builder, and the DTOs land in `apps/api/src/media` and are registered in the existing `MediaModule` (the 027 moderation precedent). No new `EngagementModule`.

**Rationale.** `MediaModule` already imports `RbacModule` (→ `TenantPrismaService`), `AuthModule` (→ `TokenService`), and binds `SESSION_REALTIME_PORT` — every dependency the feature needs is already in scope, so there is **nothing new to import and therefore NO cycle risk**. Staying inside the module also keeps `EngagementService` free to inject `ModerationService` directly (same module).

**Alternative rejected.** A standalone `EngagementModule` — rejected: it would have to re-import Rbac/Auth/realtime and risk a `media ↔ engagement` cycle for zero isolation benefit.

---

## R-PRINCIPAL — Reuse `ModerationService` for principal resolution + default-deny

**Decision.** `EngagementService` and `ReactionService` inject `ModerationService` and call `resolvePrincipal(sessionToken)` for the in-handler token verification, then `principal.isHostToken || callerIsAssistant(principal)` for the default-deny host gate. No new token verification code.

**Rationale.** Moderation already owns the exact seam: it turns a session token into a `ModerationPrincipal` (`organizationId`, `meetingId`, `occurrenceId`, `resolvedIdentityKey`, `accountId`, `guestIdentityId`, `auditActor`, `isHostToken`) and resolves whether the caller is a host-delegated assistant. Reusing it means one verification path and one default-deny definition across moderation + engagement. The host gate consults `principal.isHostToken` (the token) — it does **not** consult `HostRoleRegistry` (no `MeetingsModule` import), exactly like hand-raise.

**Alternative rejected.** Re-verifying the JWT and re-deriving host status inside engagement — rejected: a parallel auth path is the thing the spec/constitution forbid.

---

## R-AUTHZ — `@Public` participant/host live path; `engagement:manage` for the staff read only

**Decision.** Two authorization regimes:
- **Live `/session` surface (`EngagementController`):** every route is `@Public()`. Host-vs-participant authorization comes from the **token** (the default-deny gate above), not from an RBAC permission. The participant actions (vote, ask, upvote, react) carry NO permission.
- **Staff post-session read (`EngagementAdminController`):** `@OrgScoped()` + `@RequirePermission('engagement:manage')` over `TenantPrismaService`. A NEW permission `engagement:manage` was added — held by `OWNER`/`ADMIN` (org-wide) and `HOST` (own-scope via `Meeting.hostAccountId`); it is **MUTATING** and **NOT PRIVILEGED** (no MFA step-up). The `AUDITOR` does **not** hold it (the read-only-Auditor invariant — see `rbac.ts:172,266,345,390,606`).

**Rationale.** This mirrors `session:moderate` / `attendance:manage` exactly. The live host action mutates the poll/Q&A lifecycle, so the gate is `MUTATING`; the Host holds it own-scope, so it is not `PRIVILEGED`. Default-deny is the mechanism: a non-host caller on a host action is 403 + an audited `engagement.action_denied`.

**Alternative rejected.** A new permission for the live host actions — rejected: the `@Public` session-token surface authorizes host-vs-participant from the token (the 027 precedent); an RBAC permission cannot apply to a guest with no membership.

---

## R-DATA — MUTABLE lifecycle rows + APPEND-ONLY ledgers (the central data decision)

**Decision.** Split the six models by mutability:
- **MUTABLE (per-row CAS / atomic increment):** `Poll`, `PollOption`, `QaQuestion`, `ReactionWindow`. No append-only trigger.
- **APPEND-ONLY (DB triggers + `@@unique` one-per-identity):** `PollVote`, `QaUpvote`.

**Rationale.** Votes and upvotes are immutable facts whose **uniqueness** is the integrity guarantee — `@@unique(pollId|qaQuestionId, voterResolvedIdentityKey)` makes a duplicate a caught `P2002` → `409`, and the `audit_append_only()` triggers (the `hand_raise_event` + `abuse_report_event` precedent) make a row tamper-evident at the DB level. Lifecycle rows must transition, so they are mutable — but every transition is a **per-row compare-and-set** (`updateMany … where state='OPEN'`, count checked) so concurrent closers/answerers never double-apply (Article XII, no silent invalid transition). `ReactionWindow` is intentionally mutable so a window's count can increment atomically.

**Alternative rejected.** (a) An append-only event log for everything (event-sourcing the lifecycle) — rejected: over-engineered for MVP; CAS on a row is sufficient and simpler. (b) Mutable votes (one row updated on re-vote) — rejected: that loses the one-vote guarantee and is not append-only/tamper-evident.

---

## R-IDEMPOTENCY — Uniqueness-as-idempotency for votes/upvotes; CAS for lifecycle

**Decision.** Two complementary idempotency mechanisms, no client-supplied idempotency key:
- **Votes/upvotes:** the `@@unique` ledger constraint. A duplicate insert throws `P2002`, caught and mapped to `409 ALREADY_VOTED` / `409 ALREADY_UPVOTED`.
- **Lifecycle transitions:** per-row CAS — `updateMany({ where: { id, state: 'OPEN' }, … })`; `result.count !== 1` → `409 POLL_NOT_OPEN` / `409 QUESTION_NOT_OPEN`. A second close/answer/dismiss is refused, never re-applied.
- **Reactions:** the `ReactionWindow` upsert keyed on the `@@unique` window is itself idempotent at the row level (create-or-increment).

**Rationale.** The database is the single source of truth; uniqueness + CAS make concurrent writers safe without an application lock or a separate idempotency table. The vote choice stays private (only `hasVoted` is projected), so no client needs a retry key.

**Alternative rejected.** A client-supplied `Idempotency-Key` header + a processed-request ledger — rejected: unnecessary when the natural keys (identity-per-poll, row state) already enforce exactly-once semantics.

---

## R-QUIZ — Quiz correct-answer no-leak by projection-stripping

**Decision.** `PollOption.isCorrect` and the per-option tally are **stripped from every read and realtime projection while the poll is OPEN** and disclosed only when `CLOSED`. Implemented in `EngagementService.toPollDto` (`...(closed ? { voteCount, isCorrect } : {})`), `pollStatePayload` (never carries `isCorrect`), and `pollResultsPayload` (only emitted on close).

**Rationale.** FR-004: a participant must never learn the correct answer or the live tally while voting. Doing this at the **projection** layer (not by withholding the column) means the host's authoring write is simple and the room render is the single place correctness is gated — proven by `INV-QUIZ-CORRECT-ANSWER-NO-LEAK`.

**Alternative rejected.** Storing correct answers in a separate table revealed on close — rejected: redundant; the projection strip is sufficient and keeps options in one place.

---

## R-REALTIME — Push-only deltas through `SESSION_REALTIME_PORT`; REST is authoritative

**Decision.** Every committed REST write re-emits a **push-only** delta through the existing `SESSION_REALTIME_PORT` (four methods added: `pollState`, `pollResults`, `qaQuestion`, `reactionBurst`). The socket carries no mutations; it is a no-op when realtime is disabled (`session-realtime.noop.ts`) and the live emit is in `media.gateway.ts`. The realtime poll-state payload **strips quiz `isCorrect`** (FR-004) — results travel only via `pollResults` on close.

**Rationale.** REST-authoritative + push-only is the 004/005/027 control-plane discipline: state changes are committed transactionally first, then broadcast. Tests use the no-op adapter (no live socket), so the realtime path is covered without a server.

**Alternative rejected.** Mutating via the socket (a WebSocket poll-vote message) — rejected: it would split authority between REST and the socket; the spec mandates REST writes re-emit a delta.

---

## R-REACTIONS — Aggregate-only persistence + in-memory per-identity rate limit

**Decision.** A reaction is **never** stored per participant. `ReactionService` floors `now` to a `REACTION_WINDOW_SEC` bucket, then atomically upserts/increments the `(mediaSessionId, reaction, windowStartedAt)` `ReactionWindow` row, audits `reaction.window_aggregated` (kind + running count only), and pushes a `reactionBurst` (aggregate count, no identity). Rate-limiting is an **in-memory per-instance token bucket** (`buckets: Map<string,number>` keyed `identity:reaction:windowStart`, capped at `REACTION_MAX_PER_WINDOW`) → `429 REACTION_RATE_LIMITED`; expired bucket keys are pruned so the map cannot grow unbounded.

**Rationale.** FR-006: reactions are ephemeral and PII-free; a per-window aggregate is the minimum durable form. The env-tunable window/cap (`REACTION_WINDOW_SEC` default 5, `REACTION_MAX_PER_WINDOW` default 5 — `config/env.ts:584,590`) keeps the limiter configurable. The spec's non-functional note explicitly accepts a best-effort per-instance limiter at MVP.

**Alternative rejected.** (a) A per-reaction row + a count query — rejected by data-minimization (no identity should be stored) and load. (b) A Redis/cluster-safe limiter now — rejected: documented as a scale follow-up behind the same `react()` seam; in-memory satisfies MVP behavior.

---

## R-AUDIT — PII-free engagement events through the unchanged `AuditRecorder`

**Decision.** Add an `ENGAGEMENT_ACTIONS` registry (7 actions) to `@repo/shared/src/audit.ts` and typed constructors in `apps/api/src/audit/engagement-events.ts`, then spread `...ENGAGEMENT_ACTIONS` into `AuditRecorder.KNOWN_ACTIONS`. The actions:

```
poll.opened | poll.closed
qa.question_asked | qa.answered | qa.dismissed
reaction.window_aggregated
engagement.action_denied
```

The free-text PII fields (`Poll.prompt`, `PollOption.label`, `QaQuestion.body`, `QaQuestion.answerText`) are **NEVER parameters** to any constructor — they are omitted **structurally**, because the recorder's `FORBIDDEN_KEY` scrub does NOT catch a `prompt`/`label`/`body` key. `poll.closed` carries the per-option **tally** + total (the audited aggregate); per-vote rows are never audited. `reaction.window_aggregated` carries the kind + count only. `engagement.action_denied` carries `{ reason: 'not_permitted', attemptedAction }` (never content).

**Rationale.** Article XIV: every trust-relevant state change is audited through the 009 hash-chained recorder, with no secret/PII in the trail. Structural omission (rather than relying on the scrub) is the FR-008 guarantee, proven by `INV-NO-CONTENT-IN-BUILDERS`.

**Alternative rejected.** Passing the content and relying on the `FORBIDDEN_KEY` scrub — rejected: the scrub does not know `prompt`/`body` are sensitive; structural exclusion is the only safe contract.

---

## R-SCOPE — Control-plane shipped; live-media follow-ups descoped

**Decision.** Ship polls/quizzes, Q&A, and reactions — all control-plane. **Descope** whiteboard (CRDT/live data channel), webinar broadcast (SFU one-to-many), and music-audio (host audio track) as flagged `038-followup-*` control-plane slices later.

**Rationale.** The control-plane surface is buildable now on the existing `@Public /session` precedent with no live SFU; the three descoped items need live-media infrastructure not present in dev/tests (the standing decision: no live LiveKit server). Each follow-up gets its own slice.

**Alternative rejected.** Attempting the live-media items now — rejected: no live SFU in the environment; they would be untestable.
