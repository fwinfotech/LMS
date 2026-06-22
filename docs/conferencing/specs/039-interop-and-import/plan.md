# Plan — 039-interop-and-import

## Tech / structure
NestJS 11 ESM owned module apps/api/src/interop (IntegrationsModule/BookingModule sibling). Reuses RbacModule (TenantPrismaService, @OrgScoped, @RequirePermission, privileged-MFA gate), AuthModule (TokenService for the machine-credential path), AuditModule (AuditRecorder), FilesModule (FILE_OBJECT_STORAGE_PORT + FilesystemObjectStorageAdapter for at-rest export artifacts), AttendanceModule (AttendanceRecord/Certificate reads), InvitationsModule + GuestsModule (the import targets). Postgres 17 @ 5434.

## REALITY correction (binding)
Features 035-038 do NOT exist (repo ships 001-034). There is no 037 enrollment/grades and no 036 matters module. Therefore: education grade-passback exports 013 AttendanceRecord verdict/participationScore + Certificate; law DMS exports 010 File/FileVersion keyed by Meeting (the matter proxy); therapy FHIR is assembled from Meeting+AttendanceRecord+Certificate+consent facts. These reductions are documented follow-ups.

## Control-plane vs external-effect split
ALL state (export jobs + artifacts, import jobs + per-row ledger, member/guest creation) is control-plane — buildable + gate-green tonight with deterministic mock export adapters and NO network. The ONLY external reality is the LIVE bindings behind FhirExportPort / LmsGradeExportPort / LegalDmsExportPort, which go live later as an operational swap with no interface change (the 019 ConnectorPort V2 precedent). No live SFU/media.

## Module wiring (acyclic)
interop -> { database, audit, auth, rbac, files, attendance, invitations, guests }. One-way only. Bind each export port via { provide: TOKEN, useExisting: MockAdapter } (the IntegrationsModule line-57 pattern). Re-use FILE_OBJECT_STORAGE_PORT exported by FilesModule (or re-provide the FilesystemObjectStorageAdapter locally under a distinct key namespace, the 033 precedent). Register InteropModule in app.module.ts after BookingModule.

## Request-scope discipline
- Admin export/import path: @Injectable({ scope: Scope.REQUEST }), TenantPrismaService + RequestActor; import.service calls the REQUEST-scoped InvitationsService/GuestsService within the same request (NEVER from a sweeper/raw-prisma path — the booking admin-path precedent).
- No @Public participant route in this feature (interop is admin-only); so no raw-PRISMA token-scoped path needed.

## Shared changes (additive)
audit.ts INTEROP_ACTIONS (7) + union + index re-export + recorder KNOWN_ACTIONS spread; rbac.ts interop:read/interop:manage (NEW domain → rbac.test.ts mirror of integration:read/manage); env.ts 3 provider enums + a max-rows int; schema.prisma 3 models + the interop_import_row append-only trigger; tenant.ts catalog + its test.

## Migration
prisma migrate dev --create-only --name 039_interop_and_import; hand-add the interop_import_row no_update/no_delete trigger (reusing audit_append_only()) to migration.sql + migrations-extra/append_only.sql; prisma migrate dev; pnpm --filter @repo/api-client generate after DTO/controller emit.

## Gate
pnpm -r typecheck && lint && build && test (sharded), openapi:emit + api-client generate before test.