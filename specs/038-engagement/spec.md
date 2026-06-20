# Feature 038 — In-session Engagement (Education + Fitness)

## Summary
Live POLLS / QUIZZES, Q&A (ask / upvote / answer), and ephemeral REACTIONS on the existing @Public /session control-plane surface (the 004/005/027 precedent). State + default-deny authz + append-only votes + audited-aggregate-only reactions + realtime push via SESSION_REALTIME_PORT (mock gateway). Control-plane buildable now; whiteboard / webinar-broadcast / music-audio are flagged live-media follow-ups.

## User stories
- US1 (Polls/Quizzes): A host opens a poll/quiz on a live session; participants cast ONE vote each (append-only); the host closes it; results aggregate. A quiz marks correct answers, revealed only on close.
- US2 (Q&A): A participant asks a question; others upvote (one upvote per identity); the host answers or dismisses; the room sees the answered question.
- US3 (Reactions): A participant sends an emoji reaction from a fixed vocabulary; reactions are ephemeral, rate-limited per identity, and stored/audited as per-window aggregates only.

## Functional requirements
- FR-001 DEFAULT-DENY: only the meeting host (or host-delegated assistant) may open/close a poll or answer/dismiss a Q&A question; a refused attempt records engagement.action_denied and returns 403.
- FR-002 ONE-VOTE-PER-IDENTITY: at most one PollVote per resolved identity per poll (append-only); a duplicate returns 409 ALREADY_VOTED.
- FR-003 POLL LIFECYCLE: a vote is accepted only while the poll is OPEN; voting on a DRAFT/CLOSED poll returns 409 POLL_NOT_OPEN. Lifecycle transitions are per-row CAS.
- FR-004 QUIZ CORRECTNESS: PollOption.isCorrect is never disclosed to participants (read or realtime) while OPEN; revealed on CLOSED.
- FR-005 Q&A: one question per ask; one upvote per identity per question (409 ALREADY_UPVOTED on duplicate); host answers (ANSWERED) or dismisses (DISMISSED) via per-row CAS.
- FR-006 REACTIONS: a fixed emoji vocabulary; ephemeral (no per-participant row); per-identity rate-limited (429 REACTION_RATE_LIMITED); persisted + audited as per-window aggregates only (engagement.reactions_aggregated).
- FR-007 TENANT ISOLATION: every row organizationId-scoped; a foreign org/id is 404 by construction.
- FR-008 AUDIT PII-FREE: no engagement.* payload carries the prompt, option labels, question body, or answer text — ids/kind/counts only.
- FR-009 REALTIME: committed REST writes re-emit a push-only delta through SESSION_REALTIME_PORT (no mutations on the socket); no-op when realtime disabled.

## Invariants (named loudly in tests)
one-vote-per-identity; poll-lifecycle; default-deny; tenant-isolated; quiz-correct-answer-no-leak; reaction-aggregate-only.

## Out of scope (flagged live-media follow-ups)
whiteboard (CRDT/live data channel); webinar broadcast (SFU one-to-many); music-audio (host audio track). Each gets its own 038-followup-* control-plane slice later.

## Non-functional
Reaction rate-limit is best-effort per-instance (in-memory token bucket) at MVP; cluster-safe limiter is a scale follow-up.
