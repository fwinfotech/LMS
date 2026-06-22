# Plan: 028 — Meeting Access Hardening

## Technical context
NestJS 11 ESM (imports .js, import type, strict TS no-any no-console), Prisma 7.8 (additive models + append-only triggers), jose HS256 tokens (existing key/purposes), Vitest. No live SFU (MediaServerPort mock). Reuses 002 JoinLink + token, 003 lobby reconnect, 004 media role mapping.

## Approach
Control-plane-first, media-effect-deferred. Extend JoinLinksService.verify with passcode + binding gates (DB-authoritative); insert a re-proof gate into lobby.service.tryReadmission AFTER the lock check; add an append-only MeetingHostGrant roster + host-grant service for co-host/transfer because the single Meeting.hostAccountId column cannot represent multiple/transferred hosts; resolve a live grant to HOST at the one media role→grant mapping. The live re-grant of an already-connected SFU session is behind HostRoleEffectPort (mock LocalLiveKitAdapter) — flagged follow-up.

## Constitution check (PASS)
- I Security default-deny: every gate refuses-then-audits; backward-compatible null-guards.
- VI Least privilege: reuses meeting:update/read (no matrix churn); host-of-this-meeting own-scope at the service layer.
- VII Tenant isolation: organizationId on every new row + scoped queries; @Public paths use raw PRISMA scoped by token/link org claim.
- X Server-authoritative: all decisions request-time + server-side; no client-trusted token claim authorizes.
- XII Idempotency: ProcessedReproof + MeetingInvitee/MeetingPasscode @@unique + P2002 catch; 409 on invalid host-grant transition.
- XIV Audit: additive MEETING_ACCESS_ACTIONS through the unchanged AuditRecorder; append-only MeetingHostGrant trigger.
- XV Tests: US-mapped + negatives + tenant + append-only + audit-completeness.
- XVI Migrations: --create-only then hand-append triggers then migrate dev.
- XVII Boundary validation: class-validator DTOs + Zod for the @Public passcode/proof payload; env Zod.

## Module wiring (acyclic)
Extend MeetingsModule with the access services/controllers/ports. Media role resolution consults the meetings-owned host-grant read-model via HOST_ROLE_PORT (safe default in MediaModule, useExisting-rebound) — never import MeetingsModule into MediaModule. If a cycle persists, a @Global registry self-registered at onModuleInit (erasure/IntegrationEventBus precedent).

## Deferred (flagged, not dropped)
Live SFU in-session re-grant propagation; passcode auto-expiry sweeper; live identity step-up for re-proof.