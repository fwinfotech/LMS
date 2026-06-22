# Feature 038 — Tasks (dependency-ordered)

T001 [schema] Add Poll/PollOption/PollVote/QaQuestion/QaUpvote/ReactionWindow models + PollKind/PollState/QaQuestionState/ReactionKind enums to schema.prisma. @@unique(pollId,voterResolvedIdentityKey) on PollVote; @@unique(qaQuestionId,voterResolvedIdentityKey) on QaUpvote; @@unique(mediaSessionId,reaction,windowStartedAt) on ReactionWindow. @@map snake_case for poll_vote/qa_upvote.
T002 [migration] `prisma migrate dev --create-only --name 038_engagement`; hand-edit the tail to add the append-only DO $$ block (poll_vote/qa_upvote no_update/no_delete -> audit_append_only(), to_regclass guards, copy migration.sql:148-174); `prisma migrate dev` to apply.
T003 [migration-extra] Append the same DO $$ block to migrations-extra/append_only.sql (deploy source of truth).
T004 [tenant] Add the 6 models to TENANT_OWNED_MODELS in tenant.ts (+ feature-038 comment); update tenant.test.ts sorted array + grouped assertion.
T005 [shared/audit] Add ENGAGEMENT_ACTIONS const + EngagementAction type + union entry in audit.ts; re-export in index.ts.
T006 [api/audit] Spread ...ENGAGEMENT_ACTIONS into KNOWN_ACTIONS in audit-recorder.service.ts.
T007 [api/audit] Create engagement-events.ts typed constructors (PII-free; mirror moderation-events.ts).
T008 [shared/rbac] Add engagement:manage to PERMISSIONS + OWNER/ADMIN/HOST role arrays in rbac.ts.
T009 [shared/rbac-test] Update rbac.test.ts EXPECTED_MATRIX + MUTATING set + PRIVILEGED exclusion + focused it() blocks + zero-for-PARTICIPANT/ASSISTANT/AUDITOR.
T010 [dto] Create dto/engagement.dto.ts (DTOs + wire enums, explicit @ApiProperty) and dto/engagement-events.dto.ts (realtime payloads).
T011 [port] Add pollState/pollResults/qaQuestion/reactionBurst to SessionRealtimePort (session-realtime.port.ts); implement no-ops in session-realtime.noop.ts; implement emits in media.gateway.ts (strip quiz isCorrect until CLOSED).
T012 [service] Create engagement.service.ts (open/close poll, vote, results, ask/upvote/answer/dismiss Q&A; reuse ModerationService; default-deny + audit + realtime; per-row CAS; P2002 -> 409).
T013 [service] Create reaction.service.ts (ephemeral aggregate upsert+increment, per-identity in-memory rate-limit -> 429, reactionBurst push, engagement.reactions_aggregated on window roll).
T014 [controller] Create engagement.controller.ts (@Public /session routes) + engagement-admin.controller.ts (@OrgScoped engagement:manage staff read).
T015 [module] Register controllers + services in media.module.ts (mirror 027 additions). Add env keys in config/env.ts (reaction window/max + optional sweep flag).
T016 [contract] `pnpm --filter @repo/api-client generate` (emits openapi first).
T017 [test] Write engagement.e2e.spec.ts covering all invariants (unique slugs/emails per test).
T018 [gate] pnpm -r typecheck && lint && build; run the sharded api suite; verify openapi + api-client committed clean.
