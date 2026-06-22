# Implementation Plan: 036 — Matter / Case Management

## Technical Context
NestJS 11 ESM (apps/api), Prisma 7.8 (packages/database), strict TS, class-validator DTOs + @ApiProperty explicit type:, AuditRecorder (Article XIV), TenantPrismaService (Article VII), default-deny RBAC (Article VI), append-only DB triggers (Article XVI). NEW module apps/api/src/matters/ — a privilege/recording SIBLING (the 030 precedent). No live media; no @Cron.

## Reuse vs New
- NEW: MatterModule + 4 models + matter:read/manage permission domain + MATTER_ACTIONS.
- REUSE: 014 LegalHoldsService.place + LegalHold model + legalhold:manage + admin.legal_hold.placed (bulk-hold); 008 Recording.contentHash + integrity gate (certification); 010 File / 030 RecordingPrivilegeInterval+SealedSession (linkage, read-only through the tenant client); AuditRecorder; TenantPrismaService; the legal-holds.controller.ts requireAccountId + assertScopeBelongsToOrg patterns.

## Cycle / request-scope analysis
- NO dependency cycle: Matter only READS linked rows (recordingId/fileId/mediaSessionId) via TenantPrismaService — it never imports PrivilegeModule/RecordingModule for behavior. The privilege manifest deriver (030) is untouched (a privileged recording in a matter still serves its excluded manifest).
- LegalHoldsService reuse needs AdminModule to export it + MatterModule to import AdminModule (one-way, acyclic — Admin does not import matters). Fallback: call the LegalHold model directly via TenantPrismaService if export proves awkward.
- NO request-scope trap: all routes are @OrgScoped (no @Public participant path), so TenantPrismaService is the correct client throughout (no raw-PRISMA token-scoping needed).

## Phases
1. Schema: add enums + 4 models + Organization back-relation; register in tenant catalog + catalog test. Migration: `prisma migrate dev --create-only --name 036_matter_management`, append the exhibit + certification append-only triggers (mirror the 030 block) to migration.sql AND append_only.sql, then `prisma migrate dev`.
2. Shared: rbac.ts (+matter:read/manage, MUTATING+PRIVILEGED) + rbac.test.ts (exhaustive sets, mirror attendance + legalhold); audit.ts MATTER_ACTIONS + union + index.ts re-export; audit-recorder KNOWN_ACTIONS spread.
3. API: matter-events.ts builders; services (matters/exhibit/certification/matter-legal-hold); DTOs + mappers; 4 controllers; AppModule register.
4. Contract: openapi:emit + @repo/api-client generate (commit schema.ts).
5. Tests: matters.spec.ts (acceptance + invariants) + matters-rbac.spec.ts.

## Gate
pnpm -r typecheck && lint && build; emit openapi + api-client generate (controllers/DTOs changed); api suite sharded (vitest --shard=N/4 --no-file-parallelism). Unique slugs/keys per test (randomUUID) — shared DB never reset.