# Implementation Plan: 030 — Privilege & Evidence

## Technical Context
NestJS 11 ESM (apps/api), Prisma 7 (packages/database), Vitest. NEW PrivilegeModule — a 008 RecordingModule SIBLING (the chat/breakout/recording precedent), NOT an extension of RecordingModule or MediaModule. Imports AuthModule (TokenService), RbacModule (admin reads), AuditModule, forwardRef(()=>RecordingModule), MediaModule.

## Control-plane vs media-effect split
- CONTROL PLANE (built now, gate-green): host-driven open/close of privilege intervals on a live MediaSession; the server-derived RecordingManifest (captured span MINUS privileged intervals); the SealedSession default-deny + audited access gate; the append-only custody; the resolve sweeper.
- MEDIA EFFECT (mock + flagged follow-up): byte-level redaction of the excluded spans from the egress output, behind PRIVILEGE_REDACTION_PORT with a deterministic MockPrivilegeRedactionAdapter. The manifest excludes the interval regardless, so the invariant holds today.

## Cycle avoidance (the 020 erasure-registry precedent)
RecordingModule provides+exports an empty RecordingPrivilegeRegistry; PrivilegeModule self-registers its manifest-deriver at onModuleInit. RecordingModule's serve path consults the registry interface, never the PrivilegeModule type — acyclic.

## Request-scope + public-route discipline
The @Public /session privilege/seal handlers resolve the meeting_host token in-handler (RecordingService.resolvePrincipal) and use RAW @Inject(PRISMA) scoped by the path orgId — NEVER TenantPrismaService (the 004/008/branding-public precedent). Admin reads use @OrgScoped + recording:read + TenantPrismaService.

## Data model
See schemaModels. Append-only event tables get @@map snake_case + no_update/no_delete triggers reusing audit_append_only()/recording_event_append_only() in migrations-extra/append_only.sql AND the generated migration.sql tail (create-only flow). RecordingPrivilegeInterval uses a guarded endedAt CAS (open->closed once), not a hard no_update trigger.

## Audit (Article XIV)
Add PRIVILEGE_ACTIONS to packages/shared/src/audit.ts (+ union + index re-export + KNOWN_ACTIONS spread). Builders in apps/api/src/audit/privilege-events.ts. PII-free.

## RBAC
No new permission. Marking is host-authoritative on the @Public surface; admin reads reuse recording:read. rbac.test.ts UNTOUCHED.

## Scheduling (Article X)
PRIVILEGE_RESOLVE_SWEEP_ENABLED (default off in test) @Cron sweeper, directly-invocable resolvePending().

## Gate
pnpm -r typecheck && lint && build && test; emit openapi + api-client generate (new controllers/DTOs).