# Feature 038 — Implementation Plan

## Tech context
NestJS 11 ESM (apps/api), Prisma 7 (packages/database), shared zod/audit/rbac (packages/shared), generated api-client. Lands ENTIRELY inside apps/api/src/media (MediaModule) — the 027 moderation precedent (media.module.ts:16,159-177). No new NestJS module.

## Key decisions
1. NO NEW MODULE. Controllers/services/audit-builder/payloads live in apps/api/src/media. MediaModule already imports RbacModule (TenantPrismaService), AuthModule (TokenService), and binds SESSION_REALTIME_PORT — nothing new to import, so NO cycle risk.
2. REUSE ModerationService for principal resolution + default-deny. EngagementService/ReactionService inject ModerationService and call resolvePrincipal/callerIsAssistant + read principal.isHostToken (moderation.service.ts:233,278). No new token verification.
3. NEW PERMISSION engagement:manage (justified — no existing permission fits the host @Public author path + staff post-session read). Mirror the session:moderate pair in rbac.ts + rbac.test.ts (held by OWNER/ADMIN/HOST; MUTATING; not PRIVILEGED; Host own-scope).
4. NEW AUDIT actions ENGAGEMENT_ACTIONS (additive): poll_opened/poll_closed/qa_question_asked/qa_answered/qa_dismissed/reactions_aggregated/action_denied. Wire through audit.ts union + index.ts re-export + KNOWN_ACTIONS spread.
5. CONTROL-PLANE vs LIVE-MEDIA split: ship polls/quizzes/Q&A/reactions (all control-plane); descope whiteboard/webinar/music as flagged follow-ups. Realtime is via the existing port (mock in tests).
6. DATA model: MUTABLE lifecycle rows (Poll, PollOption, QaQuestion, ReactionWindow) — per-row CAS, no append-only trigger; APPEND-ONLY ledgers (PollVote, QaUpvote) — @@unique one-per-identity + audit_append_only() triggers (the hand_raise_request + abuse_report_event precedent).

## Request-scope + cycle traps
- @Public surfaces inject RAW PRISMA scoped by principal.organizationId (NEVER TenantPrismaService — guest has no membership). Only the @OrgScoped staff read uses TenantPrismaService. (the 004/005/027 split.)
- Stay inside MediaModule to avoid a media<->engagement cycle. Do not import MeetingsModule; principal.isHostToken suffices (hand-raise does not consult HostRoleRegistry).

## Migration recipe (the documented flow)
`prisma migrate dev --create-only --name 038_engagement` -> add the append-only DO $$ trigger block for poll_vote + qa_upvote (copy migration.sql:148-174) -> `prisma migrate dev`. Mirror the block into migrations-extra/append_only.sql (source of truth for migrate deploy). @@unique on the two ledger tables is expressed in schema (no WHERE clause needed, unlike 027's partial unique).

## Gate
pnpm -r typecheck && lint && build; `pnpm --filter @repo/api-client generate` after controllers/DTOs land; api suite sharded (vitest --shard=N/4 --no-file-parallelism).
