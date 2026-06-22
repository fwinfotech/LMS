# Implementation Plan: 027 — In-Meeting Moderation Controls

## Technical Context
NestJS 11 ESM, Prisma 7, Postgres. All code lands in `apps/api/src/media/*` (MediaModule) — REUSE, no new module, no new import edge (avoids cycles). Mirrors feature 005 (screen-share) almost verbatim: @Public session-token control surface + a small @OrgScoped staff read, ports with mock default adapters, append-only event rows, SESSION_REALTIME_PORT push, AuditRecorder.

## Control-plane vs media-effect split
- Control-plane (buildable now, gate-green): ParticipantMediaState mutations (force-mute marker, eject→DISCONNECTED), LobbyArrival.EJECTED, HandRaiseRequest lifecycle, AbuseReport append-only, all audit + realtime deltas.
- Media effect (flagged follow-up): MODERATION_MEDIA_PORT.forceMute/forceDisconnect behind MockModerationMediaAdapter (non-connecting). Live RoomServiceClient wiring is deferred, gated on an env flag, never required by the suite. Precedent: feature 005 revoke stops a share in the control plane with no live SFU effect.

## Authorization
@Public participant + host/assistant actions: session token verified in-handler (resolvePrincipal), default-deny from principal.isHostToken OR LobbyArrival.decidedByActorType==='ASSISTANT'. Raw @Inject(PRISMA) scoped by the token org claim — NEVER TenantPrismaService. The staff abuse-report review is the only @OrgScoped surface; reuse existing `session:read` for the list (no rbac.test.ts churn) and keep review-state transitions minimal — prefer the no-new-permission path; if `session:moderate` is wired, update rbac.test.ts.

## Data + migrations
Additive schema: new models/enums + EJECTED enum value + ParticipantMediaState columns. `prisma migrate dev --create-only --name 027_moderation`, hand-add append-only triggers (reusing audit_append_only()) to migration.sql tail AND migrations-extra/append_only.sql, then `prisma migrate dev`. Register new tenant-owned models if a tenant catalog test exists.

## Audit
Add MODERATION_ACTIONS (12) to packages/shared/src/audit.ts (+ action union), re-export in index.ts, spread into KNOWN_ACTIONS in audit-recorder.service.ts; builders in apps/api/src/audit/moderation-events.ts (PII-free, note omitted structurally).

## Realtime
Extend SESSION_REALTIME_PORT minimally: reuse participantState (mute) + participantLeft (eject); add staff-only handRaised/abuseReported (+ handLowered whole-room). Update Noop adapter, gateway, and the test RecordingSessionRealtimeAdapter.

## Constitution gates
Tenant scoping (every row organizationId) ✔; default-deny ✔; audit every state change ✔; append-only abuse evidence ✔; server-authoritative + idempotent ✔; i18n for any new user-facing strings (frontend, out of API scope tonight) — API error codes only.

## Gate
emit openapi + api-client generate (controllers/DTOs changed) → pnpm -r typecheck && lint && test && build.
